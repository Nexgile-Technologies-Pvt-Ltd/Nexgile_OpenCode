/**
 * The last check of each database, index, model and service that looks at texts (RDY-4, #2130), and the names of what is still there of the ones before.
 * Whoever works on one says it again and again. When it says nothing any more, another program goes on, and the first one writes nothing after that.
 */
import type { JsonObject } from '../contracts/index.ts'
import type { ProofKind } from '../proof/index.ts'
import type { CheckingState } from './connection-checks.ts'
import { all, one, partOf, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'

/** Which one it is: a connection, the role of a model, or a service of the settings file. */
export interface ProofPlace {
  kind: ProofKind
  name: string
}
export interface ConnectionProofRow extends ProofPlace {
  id: string
  system: string
  /** A digest of the settings. */
  of: string
  /** What whoever asked allows. */
  given: JsonObject
  by: string
  at: Date
  /** `leaving`: it only takes away what it has made. */
  state: CheckingState
  why: string | null
  isStopAsked: boolean
  report: JsonObject | null
  /** What it has made and not yet taken away. */
  made: string[]
  endedAt: Date | null
  triedAt: Date | null
  triedOf: string | null
  /** With this one. */
  takes: number
}
type Raw = Omit<ConnectionProofRow, 'given' | 'report' | 'made'> & Record<'given' | 'made', string> & { report: string | null }
const toRow = ({ given, report, made, ...row }: Raw): ConnectionProofRow => ({ ...row, given: JSON.parse(given) as JsonObject, report: report === null ? null : (JSON.parse(report) as JsonObject), made: JSON.parse(made) as string[] })
const jsonOf = (value: JsonObject | null): string | null => (value === null ? null : saveableJson(value))
/** A list goes as JSON: the driver writes an empty one otherwise than one with something in it. */
const listOf = (tx: AreaTx, names: readonly string[]) => partOf(tx)`array(select jsonb_array_elements_text(${JSON.stringify(names)}::text::jsonb))`

const columnsOf = (tx: AreaTx) => partOf(tx)`
  p.kind, p.name, p.id::text as id, p.system, p.checked_what as "of", p.given::text as given, p.asked_by as "by", p.asked_at as "at", p.state, p.why, p.is_stop_asked as "isStopAsked", p.report::text as report,
  to_json(p.made)::text as made, p.ended_at as "endedAt", p.tried_at as "triedAt", p.tried_what as "triedOf", p.takes`
const at = (tx: AreaTx, { kind, name }: ProofPlace) => partOf(tx)`p.area_id = ${tx.area} and p.kind = ${kind} and p.name = ${name}`

export async function getConnectionProof(tx: AreaTx, place: ProofPlace): Promise<ConnectionProofRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columnsOf(tx)} from connection_proofs p where ${at(tx, place)}`)
  return row && toRow(row)
}
/** When a check came to its end, with which settings, for each one of the area that has had one. */
export async function listConnectionProofsTried(tx: AreaTx): Promise<Array<ProofPlace & { of: string; at: Date }>> {
  return all(await sqlOf(tx)<ProofPlace & { of: string; at: Date }>`select kind, name, tried_what as "of", tried_at as "at" from connection_proofs where area_id = ${tx.area} and tried_at is not null`)
}
/** The same for whoever writes it in this transaction: nobody else changes it until then. */
export async function holdConnectionProof(tx: AreaTx, place: ProofPlace): Promise<ConnectionProofRow | null> {
  const row = one(await sqlOf(tx)<Raw>`select ${columnsOf(tx)} from connection_proofs p where ${at(tx, place)} for update`)
  return row && toRow(row)
}

/** Takes the place of the last one, whose end stays as long as this one has none, and what it has left there. False: one is at work. */
export async function beginConnectionProof(tx: AreaTx, { kind, name, id, system, of, given, by, at }: Pick<ConnectionProofRow, 'kind' | 'name' | 'id' | 'system' | 'of' | 'given' | 'by' | 'at'>): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into connection_proofs as p (area_id, kind, name, id, system, checked_what, given, asked_by, asked_at, state)
    values (${tx.area}, ${kind}, ${name}, ${id}::uuid, ${system}, ${of}, ${jsonOf(given)}::text::json, ${by}, ${at}, 'open')
    on conflict (area_id, kind, name) do update set
      id = excluded.id, system = excluded.system, checked_what = excluded.checked_what, given = excluded.given, asked_by = excluded.asked_by, asked_at = excluded.asked_at, state = 'open', why = null, is_stop_asked = false,
      report = null, ended_at = null, held_by = null, held_until = null, takes = 0
    where p.state not in ('open', 'leaving') returning p.name`).length > 0
}

/** For `holder` until `until`. Null: it is over, or another program has it. */
export async function takeConnectionProof(tx: AreaTx, place: ProofPlace, holder: string, { now, until }: { now: Date; until: Date }): Promise<ConnectionProofRow | null> {
  const row = one(await sqlOf(tx)<Raw>`
    update connection_proofs p set held_by = ${holder}, held_until = ${until}, takes = p.takes + 1
    where ${at(tx, place)} and p.state in ('open', 'leaving') and (p.held_until is null or p.held_until <= ${now}) returning ${columnsOf(tx)}`)
  return row && toRow(row)
}

/** A program works on a check of this database or index now. */
export async function isConnectionProofAtWork(tx: AreaTx, connection: string, now: Date): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from connection_proofs p where p.area_id = ${tx.area} and p.kind in ('database', 'index') and p.name = ${connection} and p.state in ('open', 'leaving') and p.held_by is not null and p.held_until > ${now}`).length > 0
}

/** Whoever works on it, and on which one. */
export interface ProofHolder extends ProofPlace {
  id: string
  holder: string
}
const heldBy = (tx: AreaTx, { id, holder, ...place }: ProofHolder) => partOf(tx)`${at(tx, place)} and p.id = ${id}::uuid and p.held_by = ${holder} and p.state in ('open', 'leaving')`

/** Somebody works on it still, and `now` is what stands: null when nothing is new. Null: it belongs to another program, or it is over or gone. */
export async function saveConnectionProof(tx: AreaTx, by: ProofHolder, now: Pick<ConnectionProofRow, 'report' | 'made'> | null, until: Date): Promise<Pick<ConnectionProofRow, 'isStopAsked'> | null> {
  const news = now === null ? partOf(tx)`` : partOf(tx)`report = ${jsonOf(now.report)}::text::json, made = ${listOf(tx, now.made)},`
  return one(await sqlOf(tx)<Pick<ConnectionProofRow, 'isStopAsked'>>`update connection_proofs p set ${news} held_until = ${until} where ${heldBy(tx, by)} returning p.is_stop_asked as "isStopAsked"`)
}

/** This program does nothing with it any more. Nobody takes it before `until`. `isLate`: it had trouble with it, and that counts as one try. */
export async function letGoConnectionProof(tx: AreaTx, by: ProofHolder, until: Date | null, isLate = false): Promise<void> {
  await sqlOf(tx)`update connection_proofs p set held_by = null, held_until = ${until}, takes = greatest(0, p.takes - ${isLate ? 0 : 1}::int) where ${heldBy(tx, by)}`
}

/** `leaving`: what it has made is taken away as soon as that is possible. `isTried`: it came to its end with these settings. False: it belongs to another program. */
export async function endConnectionProof(tx: AreaTx, by: ProofHolder, { state, why, report, made, isTried }: Pick<ConnectionProofRow, 'state' | 'why' | 'report' | 'made'> & { isTried: boolean }, at: Date, until: Date | null = null): Promise<boolean> {
  return (await sqlOf(tx)`
    update connection_proofs p set state = ${state}, why = ${why}, report = ${jsonOf(report)}::text::json, made = ${listOf(tx, made)}, held_by = null, held_until = ${until}, takes = 0,
      ended_at = case when ${state}::text <> 'leaving' then ${at}::timestamptz end, tried_at = case when ${isTried}::boolean then ${at}::timestamptz else p.tried_at end, tried_what = case when ${isTried}::boolean then p.checked_what else p.tried_what end
    where ${heldBy(tx, by)} returning p.name`).length > 0
}

/** False: it is over already, or it is another one. */
export async function stopConnectionProof(tx: AreaTx, place: ProofPlace, id: string): Promise<boolean> {
  return (await sqlOf(tx)`update connection_proofs p set is_stop_asked = true where ${at(tx, place)} and p.id = ${id}::uuid and p.state = 'open' returning p.name`).length > 0
}

/** Tries once more to take away what the last check has left. Its report stays. False: it is not over, or it is another one. */
export async function cleanUpConnectionProof(tx: AreaTx, place: ProofPlace, id: string): Promise<boolean> {
  return (await sqlOf(tx)`
    update connection_proofs p set state = 'leaving', ended_at = null, is_stop_asked = false, held_until = null, takes = 0
    where ${at(tx, place)} and p.id = ${id}::uuid and p.state in ('done', 'stopped', 'failed') returning p.name`).length > 0
}

/** With its connection. What a check has left there stays there, as with every other thing of a connection that is gone. */
export async function deleteConnectionProofs(tx: AreaTx, name: string): Promise<void> {
  await sqlOf(tx)`delete from connection_proofs where area_id = ${tx.area} and kind in ('database', 'index') and name = ${name}`
}
