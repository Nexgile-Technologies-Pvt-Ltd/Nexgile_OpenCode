/** What people ask about runs in plain language (OBS-6): kept for a day, encrypted, and what the answers of each day have cost. */
import type { Decimal } from '../contracts/json.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { one, partOf, sqlOf, type AreaTx } from './internal.ts'

export type RunQuestionState = 'works' | 'answered' | 'failed' | 'stopped'

/** What the model was asked for a question, until now. */
export interface QuestionUse {
  calls: number
  inputTokens: number
  outputTokens: number
  costUsd: Decimal
}

export interface RunQuestionRow extends Encrypted, QuestionUse {
  id: string
  personId: string
  /** Of the area, such as `2026-12-28`. */
  day: string
  askedAt: Date
  /** It looks at every run of the area, and not only at those of the person. */
  seesAll: boolean
  state: RunQuestionState
  /** Of one that failed, and else null. */
  reason: string | null
  /** By how many programs it was begun or gone on with. */
  takes: number
}

const columns = (tx: AreaTx) => partOf(tx)`
  id, person_id as "personId", day::text as day, asked_at as "askedAt", sees_all as "seesAll", state, reason, ciphertext, key_id as "keyId", calls, input_tokens::int as "inputTokens",
  output_tokens::int as "outputTokens", trim_scale(cost_usd)::text as "costUsd", takes`
const toRow = (row: RunQuestionRow): RunQuestionRow => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) })

/**
 * Writes a question down, and this program works on it. `there`: this person has asked it already, with this id. `busy`: another question of
 * theirs is still answered. `taken`: the id belongs to a question of somebody else.
 */
export async function addRunQuestion(tx: AreaTx, { id, personId, day, askedAt, seesAll, ciphertext, keyId }: Pick<RunQuestionRow, 'id' | 'personId' | 'day' | 'askedAt' | 'seesAll' | keyof Encrypted>, { program, until }: { program: string; until: Date }): Promise<'added' | 'there' | 'busy' | 'taken'> {
  const sql = sqlOf(tx)
  const added = await sql`
    insert into run_questions (area_id, id, person_id, day, asked_at, sees_all, state, ciphertext, key_id, program, taken_until, takes)
    values (${tx.area}, ${id}, ${personId}, ${day}::text::date, ${askedAt}, ${seesAll}, 'works', ${ciphertext}, ${keyId}, ${program}, ${until}, 1) on conflict do nothing returning id`
  if (added.length > 0) return 'added'
  const known = one(await sql<{ mine: boolean }>`select person_id = ${personId} as mine from run_questions where area_id = ${tx.area} and id = ${id}`)
  return known === null ? 'busy' : known.mine ? 'there' : 'taken'
}

/** What a person has asked on this day, the first question first. */
export async function listRunQuestions(tx: AreaTx, { personId, day }: Pick<RunQuestionRow, 'personId' | 'day'>): Promise<RunQuestionRow[]> {
  return (await sqlOf(tx)<RunQuestionRow>`select ${columns(tx)} from run_questions where area_id = ${tx.area} and person_id = ${personId} and day = ${day}::text::date order by asked_at, id`).map(toRow)
}

export interface TakenQuestion {
  id: string
  program: string
}

/** Keeps what was found out until now. False: it is over, or another program works on it. */
export async function keepRunQuestion(tx: AreaTx, { id, program }: TakenQuestion, { ciphertext, keyId, calls, inputTokens, outputTokens, costUsd, until }: Encrypted & QuestionUse & { until: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update run_questions set ciphertext = ${ciphertext}, key_id = ${keyId}, calls = ${calls}, input_tokens = ${inputTokens}, output_tokens = ${outputTokens}, cost_usd = ${costUsd}::numeric, taken_until = ${until}
    where area_id = ${tx.area} and id = ${id} and program = ${program} and state = 'works' returning id`).length > 0
}

/** This program goes on with it for so long. False: it is over, or another program works on it. */
export async function holdRunQuestion(tx: AreaTx, { id, program }: TakenQuestion, until: Date): Promise<boolean> {
  return (await sqlOf(tx)`update run_questions set taken_until = ${until} where area_id = ${tx.area} and id = ${id} and program = ${program} and state = 'works' returning id`).length > 0
}

/** There is an answer, or there will be none. `program` null: whichever works on it. False: it was over already. */
export async function endRunQuestion(tx: AreaTx, { id, program }: { id: string; program: string | null }, { state, reason, at }: { state: Exclude<RunQuestionState, 'works'>; reason: string | null; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    update run_questions set state = ${state}, reason = ${reason}, ended_at = ${at}, taken_until = null
    where area_id = ${tx.area} and id = ${id} and state = 'works' ${program === null ? partOf(tx)`` : partOf(tx)`and program = ${program}`} returning id`).length > 0
}

/** The next question whose program is gone. This one goes on with it. */
export async function takeRunQuestion(tx: AreaTx, { program, now, until }: { program: string; now: Date; until: Date }): Promise<RunQuestionRow | null> {
  const row = one(await sqlOf(tx)<RunQuestionRow>`
    update run_questions set program = ${program}, taken_until = ${until}, takes = takes + 1 where area_id = ${tx.area} and id = (
      select id from run_questions where area_id = ${tx.area} and state = 'works' and taken_until <= ${now} order by taken_until, id limit 1 for no key update skip locked
    ) returning ${columns(tx)}`)
  return row && toRow(row)
}

/** Deletes what a person has asked, whatever the day. The one that is answered at this moment goes too, and its program finds nothing any more. */
export async function forgetRunQuestions(tx: AreaTx, personId: string): Promise<number> {
  return (await sqlOf(tx)`delete from run_questions where area_id = ${tx.area} and person_id = ${personId} returning id`).length
}

/** Deletes the questions of the days before `day`, and what those before `costsFrom` have cost. How many questions went. */
export async function deleteOldRunQuestions(tx: AreaTx, { day, costsFrom }: { day: string; costsFrom: string }): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from run_question_costs where area_id = ${tx.area} and day < ${costsFrom}::text::date`
  return (await sql`delete from run_questions where area_id = ${tx.area} and day < ${day}::text::date returning id`).length
}

// --- Money -----------------------------------------------------------------------------------------------------------------------------------

/** Sets aside what a call of the model can cost at the most. False: with it, the questions of this day would cost more than `most`. */
export async function holdQuestionMoney(tx: AreaTx, day: string, usd: Decimal, most: Decimal): Promise<boolean> {
  const sql = sqlOf(tx)
  await sql`insert into run_question_costs (area_id, day) values (${tx.area}, ${day}::text::date) on conflict do nothing`
  return (await sql`
    update run_question_costs set usd = usd + ${usd}::numeric, calls = calls + 1
    where area_id = ${tx.area} and day = ${day}::text::date and usd + ${usd}::numeric <= ${most}::numeric returning day`).length > 0
}

/** What it really cost takes the place of what was set aside. */
export async function settleQuestionMoney(tx: AreaTx, day: string, held: Decimal, spent: Decimal): Promise<void> {
  await sqlOf(tx)`update run_question_costs set usd = greatest(0, usd - ${held}::numeric + ${spent}::numeric) where area_id = ${tx.area} and day = ${day}::text::date`
}

/** What the questions of a day have cost, with what is set aside for those that are answered now. */
export async function questionCostOf(tx: AreaTx, day: string): Promise<{ usd: Decimal; calls: number }> {
  return one(await sqlOf(tx)<{ usd: Decimal; calls: number }>`select trim_scale(usd)::text as usd, calls from run_question_costs where area_id = ${tx.area} and day = ${day}::text::date`) ?? { usd: '0', calls: 0 }
}

// --- Another key ----------------------------------------------------------------------------------------------------------------------------

export type EncryptedQuestion = Encrypted & Pick<RunQuestionRow, 'id'>

export async function takeEncryptedQuestions(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string | null }): Promise<EncryptedQuestion[]> {
  const rows = await sqlOf(tx)<EncryptedQuestion>`
    select id, ciphertext, key_id as "keyId" from run_questions
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and id > ${after ?? ''} order by id limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putQuestionKey(tx: AreaTx, { id, ciphertext, keyId }: EncryptedQuestion): Promise<void> {
  await sqlOf(tx)`update run_questions set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id}`
}
