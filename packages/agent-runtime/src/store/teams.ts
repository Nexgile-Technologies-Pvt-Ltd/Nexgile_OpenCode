/**
 * What the agents of a case share (TMS-1): the right to change an object, and the budgets that the calls of their models take from. Two
 * transactions about the same thing wait for each other.
 */
import { all, one, sqlOf, type AreaTx } from './internal.ts'

// --- The right to change an object ----------------------------------------------------------------------------------------------------------

export interface RightRow {
  runId: string
  /** The step of the workflow whose agent has the right. */
  step: string
  agentId: string
  /** The helper that has it for one call, and the key of its step. */
  givenTo: string | null
  givenStep: string | null
}

/**
 * Who has the right to change an object in a case, and until the transaction ends nobody else takes or gives it. What is over counts no more,
 * also when a person lets the step go again: another one can have the right by then.
 */
export async function holdRights(tx: AreaTx, caseId: string, object: string): Promise<RightRow[]> {
  const sql = sqlOf(tx)
  await sql`select pg_advisory_xact_lock(hashtextextended(${`write_rights:${tx.area}:${caseId}:${object}`}, 0))`
  return all(
    await sql<RightRow>`
      select w.run_id as "runId", w.step, w.agent_id as "agentId", w.given_to as "givenTo", w.given_step as "givenStep"
      from write_rights w join runs r on r.area_id = w.area_id and r.id = w.run_id
      where w.area_id = ${tx.area} and w.case_id = ${caseId} and w.object = ${object} and r.ended_at is null
        and not exists (
          select 1 from run_steps s where s.area_id = w.area_id and s.run_id = w.run_id and s.key = w.step having count(*) > 0 and (bool_and(s.ended_at is not null) or max(s.ended_at) >= w.since))
      order by w.since, w.run_id, w.step`,
  )
}

/** The step of the workflow in which something with this key happens: `each/2/assess` for `each/2/assess/clerk/1`. The key itself when there is none. */
export async function openStepAround(tx: AreaTx, runId: string, key: string): Promise<string> {
  const row = one(
    await sqlOf(tx)<{ key: string }>`
      select key from run_steps where area_id = ${tx.area} and run_id = ${runId} and ended_at is null and (key = ${key} or starts_with(${key}, key || '/')) order by length(key) desc limit 1`,
  )
  return row?.key ?? key
}

/** Writes down who has the right. Call `holdRights` before. */
export async function putRight(tx: AreaTx, caseId: string, object: string, { runId, step, agentId, givenTo, givenStep }: RightRow, at: Date): Promise<void> {
  await sqlOf(tx)`
    insert into write_rights (area_id, case_id, object, run_id, step, agent_id, given_to, given_step, since)
    values (${tx.area}, ${caseId}, ${object}, ${runId}, ${step}, ${agentId}, ${givenTo}, ${givenStep}, ${at})
    on conflict (area_id, case_id, object, run_id, step) do update set agent_id = excluded.agent_id, given_to = excluded.given_to, given_step = excluded.given_step, since = excluded.since`
}

/** The call for which the rights were given is over. `to`: the helper that had them before, and has them again. */
export async function endGivenRights(tx: AreaTx, runId: string, givenStep: string, to: { agentId: string; step: string } | null): Promise<void> {
  await sqlOf(tx)`
    update write_rights set given_to = ${to?.agentId ?? null}, given_step = ${to?.step ?? null}
    where area_id = ${tx.area} and run_id = ${runId} and (given_step = ${givenStep} or starts_with(given_step, ${givenStep} || '/'))`
}

/** Takes away what the agents of these runs shared, with the records of the runs. */
export async function endTeams(tx: AreaTx, runIds: readonly string[]): Promise<void> {
  const ids = JSON.stringify(runIds)
  await sqlOf(tx)`delete from write_rights where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
  // the calls go with their budget
  await sqlOf(tx)`delete from budgets where area_id = ${tx.area} and run_id in (select jsonb_array_elements_text(${ids}::text::jsonb))`
}

// --- Budgets --------------------------------------------------------------------------------------------------------------------------------

export interface BudgetPlace {
  runId: string
  key: string
}

export interface BudgetUse {
  /** In billionths of a US dollar, with the most that the calls at work can cost. */
  usd: number
  tokens: number
  /** What the calls at work may still give back. */
  openUsd: number
  openTokens: number
}

const billionths = (usd: number): string => `${Math.floor(usd / 1e9)}.${String(usd % 1e9).padStart(9, '0')}`

/** What was taken from a budget, and until the transaction ends nobody else takes from it. */
export async function holdBudget(tx: AreaTx, { runId, key }: BudgetPlace, now: Date): Promise<BudgetUse> {
  const sql = sqlOf(tx)
  await sql`insert into budgets (area_id, run_id, key) values (${tx.area}, ${runId}, ${key}) on conflict (area_id, run_id, key) do nothing`
  const [used] = await sql<{ usd: string; tokens: string }>`
    select (used_usd * 1000000000)::bigint::text as usd, used_tokens::text as tokens from budgets where area_id = ${tx.area} and run_id = ${runId} and key = ${key} for update`
  const [open] = await sql<{ usd: string; tokens: string }>`
    select coalesce(sum(usd * 1000000000), 0)::bigint::text as usd, coalesce(sum(tokens), 0)::text as tokens from budget_calls
    where area_id = ${tx.area} and run_id = ${runId} and key = ${key} and until > ${now}`
  return { usd: Number(used!.usd), tokens: Number(used!.tokens), openUsd: Number(open!.usd), openTokens: Number(open!.tokens) }
}

/** A call takes the most that it can cost. Call `holdBudget` before. */
export async function takeFromBudget(tx: AreaTx, { runId, key }: BudgetPlace, call: { id: string; usd: number; tokens: number; until: Date }): Promise<void> {
  const sql = sqlOf(tx)
  const usd = billionths(call.usd)
  await sql`insert into budget_calls (area_id, call_id, run_id, key, usd, tokens, until) values (${tx.area}, ${call.id}, ${runId}, ${key}, ${usd}::text::numeric, ${call.tokens}, ${call.until})`
  await sql`update budgets set used_usd = used_usd + ${usd}::text::numeric, used_tokens = used_tokens + ${call.tokens} where area_id = ${tx.area} and run_id = ${runId} and key = ${key}`
}

/** A call has ended, and its budgets have what it did cost. A second time changes nothing. */
export async function settleBudgetCall(tx: AreaTx, callId: string, cost: { usd: number; tokens: number }): Promise<void> {
  const sql = sqlOf(tx)
  // in the order in which a call takes from them, so that two calls never wait for each other
  const rows = await sql<{ run_id: string; key: string }>`select run_id, key from budget_calls where area_id = ${tx.area} and call_id = ${callId} order by run_id, key`
  for (const { run_id, key } of rows) {
    await sql`select 1 from budgets where area_id = ${tx.area} and run_id = ${run_id} and key = ${key} for update`
    await sql`
      with gone as (delete from budget_calls where area_id = ${tx.area} and call_id = ${callId} and run_id = ${run_id} and key = ${key} returning usd, tokens)
      update budgets b set used_usd = greatest(b.used_usd - gone.usd + ${billionths(cost.usd)}::text::numeric, 0), used_tokens = greatest(b.used_tokens - gone.tokens + ${cost.tokens}, 0)
      from gone where b.area_id = ${tx.area} and b.run_id = ${run_id} and b.key = ${key}`
  }
}
