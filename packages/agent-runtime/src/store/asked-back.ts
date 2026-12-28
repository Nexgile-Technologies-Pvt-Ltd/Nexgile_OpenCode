/** What business systems ask before they do the work (CNX-11). The questions to people that come of it are in `inbox.ts`, by their request keys. */
import type { AskedBack } from '../contracts/tools.ts'
import { all, one, sqlOf, type AreaTx } from './internal.ts'

/** The work about which a system asks: one request of a run. */
export interface AskedWork {
  runId: string
  requestKey: string
  /** As in `ActionRequest`: after an operator has let the step go again, people are asked anew. */
  retries: number
}
export interface AskedRound {
  /** From 1. */
  round: number
  asks: AskedBack
}

/** The same round a second time changes nothing: two programs can have had the same question. */
export async function addAskedRound(tx: AreaTx, { runId, requestKey, retries }: AskedWork, { round, asks, at }: AskedRound & { at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into asked_back (area_id, run_id, request_key, retries, round, asks, created_at) values (${tx.area}, ${runId}, ${requestKey}, ${retries}, ${round}, ${JSON.stringify(asks)}::text::json, ${at})
    on conflict do nothing`
}

/** The first one first. */
export async function listAskedRounds(tx: AreaTx, { runId, requestKey, retries }: AskedWork): Promise<AskedRound[]> {
  const rows = await sqlOf(tx)<{ round: number; asks: string }>`
    select round, asks::text as asks from asked_back where area_id = ${tx.area} and run_id = ${runId} and request_key = ${requestKey} and retries = ${retries} order by round`
  return all(rows).map(({ round, asks }) => ({ round, asks: JSON.parse(asks) as AskedBack }))
}

/** The answers have led to this read. */
export async function noteAskedRead(tx: AreaTx, { runId, requestKey, retries }: AskedWork, observationId: string): Promise<void> {
  await sqlOf(tx)`update asked_back set observation_id = ${observationId} where area_id = ${tx.area} and run_id = ${runId} and request_key = ${requestKey} and retries = ${retries}`
}

/** The work of a read about which its system had asked something. Null: it had asked nothing. */
export async function getAskedWork(tx: AreaTx, observationId: string): Promise<AskedWork | null> {
  return one(await sqlOf(tx)<AskedWork>`select run_id as "runId", request_key as "requestKey", retries from asked_back where area_id = ${tx.area} and observation_id = ${observationId} limit 1`)
}

/** The words of a system can be about a person, so they go with the data of the case. */
export async function forgetAsked(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  await sqlOf(tx)`delete from asked_back where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))`
}
