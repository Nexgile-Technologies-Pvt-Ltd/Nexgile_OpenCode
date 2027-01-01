/**
 * ONE-4 (#2444): what people said about pairs of a match, in the database of the platform (migration 0814_company_match_answers.sql), and how it goes into the pairs that a match has found.
 * With an answer stand the two keys, encrypted, and numbers. No name and no address of a record is ever written.
 */
import type { AnsweredPair, MatchedPair, Said, SaidOfPair, Taught } from '@nexgile/data-across/match'
import type { OrgTx, SqlFragment } from '@nexgile/db'
import type { DataEnv } from '../../data-connections/env.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { KeptPair } from './pairs.ts'
import type { MatchOf } from './run.ts'

export const ANSWER_LABEL = 'company-match-answer'

/** How the program sees the two records now, when that speaks against the answer. `result` null: two things. */
export interface Asks { sure: number; pattern: number; result: 'same' | 'look' | null }
export interface AnswerRow extends Taught {
  id: string
  was: 'same' | 'look'
  person: { id: string | null; name: string | null }
  at: Date
  /** Null: nothing speaks against it. */
  asks: Asks | null
}
export interface AnswerOfPair extends AnswerRow { left: string; right: string }
type Sealed = AnswerRow & { value: Uint8Array }

const columns = (tx: OrgTx): SqlFragment => tx.fragment`
  a.id, a.answer as said, a.was, a.sure, a.pattern, jsonb_build_object('id', a.person_id, 'name', (select u.display_name from users u where u.id = a.person_id)) as person, a.answered_at as at, a.asks`

const open = async (env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, { value, ...row }: Sealed): Promise<AnswerOfPair> => {
  const text = new TextDecoder().decode(await env.decryptForOrg(tx, { label: ANSWER_LABEL, id: `${entryId}:${row.id}` }, unpackEncrypted(new Uint8Array(value))))
  const [left, right] = JSON.parse(text) as [string, string]
  return { ...row, left, right }
}

/** All of them about these lists, the oldest first: of two partners of one record the last one counts. */
export async function answersOf(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, lists: string, { said, asks = false }: { said?: Said; asks?: boolean } = {}): Promise<AnswerOfPair[]> {
  const rows = await tx.named('company_map.match_answers')<Sealed>`
    select ${columns(tx)}, a.keys_encrypted as value from company_match_answers a
    where a.org_id = ${tx.orgId} and a.entry_id = ${entryId} and a.lists = ${lists} and (${said ?? null}::text is null or a.answer = ${said ?? null}::text) and (not ${asks} or a.asks is not null) order by a.id`
  const answers: AnswerOfPair[] = []
  for (const row of rows) answers.push(await open(env, tx, entryId, { ...row }))
  return answers
}
/** Only the numbers that an answer teaches. */
export const taughtBy = async (tx: OrgTx, entryId: string, lists: string): Promise<Array<Taught & { id: string }>> =>
  [...(await tx.named('company_map.match_answers_taught')<Taught & { id: string }>`
    select id, answer as said, sure, pattern from company_match_answers where org_id = ${tx.orgId} and entry_id = ${entryId} and lists = ${lists} order by id`)]
/** A page of them, the newest first, and how many there are. */
export async function answersPage(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, lists: string, { after, limit }: { after: number; limit: number }): Promise<{ answers: AnswerOfPair[]; total: number }> {
  const [count] = await tx.named('company_map.match_answers_count')<{ total: number }>`select count(*)::int as total from company_match_answers where org_id = ${tx.orgId} and entry_id = ${entryId} and lists = ${lists}`
  const rows = await tx.named('company_map.match_answers_page')<Sealed>`
    select ${columns(tx)}, a.keys_encrypted as value from company_match_answers a
    where a.org_id = ${tx.orgId} and a.entry_id = ${entryId} and a.lists = ${lists} order by a.id desc offset ${after} limit ${limit}`
  const answers: AnswerOfPair[] = []
  for (const row of rows) answers.push(await open(env, tx, entryId, { ...row }))
  return { answers, total: count?.total ?? 0 }
}
export async function answerById(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, id: string): Promise<(AnswerOfPair & { lists: string }) | null> {
  const [row] = await tx.named('company_map.match_answer')<Sealed & { lists: string }>`
    select ${columns(tx)}, a.lists, a.keys_encrypted as value from company_match_answers a where a.org_id = ${tx.orgId} and a.entry_id = ${entryId} and a.id = ${id}`
  if (!row) return null
  const { lists, ...sealed } = row
  return { ...(await open(env, tx, entryId, sealed)), lists }
}

export interface NewAnswer extends Taught { entryId: string; match: MatchOf; lists: string; left: string; right: string; was: 'same' | 'look'; personId: string; at: Date }
export async function insertAnswer(env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, { entryId, match, lists, left, right, said, was, sure, pattern, personId, at }: NewAnswer): Promise<string> {
  const id = Bun.randomUUIDv7()
  const keys = Buffer.from(packEncrypted(await env.encryptForOrg(tx, { label: ANSWER_LABEL, id: `${entryId}:${id}` }, JSON.stringify([left, right])))).toString('base64')
  await tx.named('company_map.match_answer_in')`
    insert into company_match_answers (org_id, id, entry_id, lists, from_connection_id, to_connection_id, answer, was, sure, pattern, person_id, answered_at, keys_encrypted)
    values (${tx.orgId}, ${id}, ${entryId}, ${lists}, ${match.from.connectionId}, ${match.to.connectionId}, ${said}, ${was}, ${sure}, ${pattern}, ${personId}, ${at}, decode(${keys}, 'base64'))`
  return id
}
export const deleteAnswer = (tx: OrgTx, id: string) => tx.named('company_map.match_answer_out')`delete from company_match_answers where org_id = ${tx.orgId} and id = ${id}`
export const dropAnswers = async (tx: OrgTx, entryId: string): Promise<number> =>
  (await tx.named('company_map.match_answers_out')`delete from company_match_answers where org_id = ${tx.orgId} and entry_id = ${entryId} returning 1`).length
/** What speaks against an answer since the last match, or null: nothing does any more. */
export async function setAsks(tx: OrgTx, asks: ReadonlyArray<{ id: string; asks: Asks | null }>): Promise<void> {
  for (let from = 0; from < asks.length; from += 500) {
    await tx.named('company_map.match_answers_ask')`
      update company_match_answers a set asks = nullif(x.asks, 'null'::jsonb) from jsonb_to_recordset((${{ rows: asks.slice(from, from + 500) }}::jsonb) -> 'rows') as x(id uuid, asks jsonb) where a.org_id = ${tx.orgId} and a.id = x.id`
  }
}
/** How many there are of each match, for those who may not open one. */
export const answersLeft = async (tx: OrgTx, entryId: string): Promise<Array<{ from: string; to: string; lists: string; said: number; asks: number }>> =>
  [...(await tx.named('company_map.match_answers_left')<{ from: string; to: string; lists: string; said: number; asks: number }>`
    select from_connection_id as "from", to_connection_id as "to", lists, count(*)::int as said, count(asks)::int as asks from company_match_answers where org_id = ${tx.orgId} and entry_id = ${entryId} group by 1, 2, 3`)]

// ── into the pairs of a match ────────────────────────────────────────────────

export const saidOf = (answers: readonly AnswerOfPair[]): SaidOfPair[] => answers.map(({ left, right, said }) => [left, right, said])
const placeOf = (left: string, right: string): string => JSON.stringify([left, right])

export interface FoundWith {
  /** What the match was given, and what it says of these pairs by itself. */
  given: readonly SaidOfPair[]
  answered: readonly AnsweredPair[]
  /** What people say now: somebody can have answered, or taken an answer back, while the match was on its way. */
  now: readonly AnswerOfPair[]
  /** The records of the side "from" that the match has looked at. */
  isOfMatch: (left: string) => boolean
  /** Those of the match before, for the marks on them. */
  old: readonly KeptPair[]
}
/** The pairs of a match with what people say about them at the moment in which they are written. Pure. */
export function withAnswers(found: readonly MatchedPair[], { given, answered, now, isOfMatch, old }: FoundWith): KeptPair[] {
  const byLeft = new Map<string, MatchedPair>(found.map((pair) => [pair.left, pair]))
  const byItself = new Map(answered.map((pair) => [placeOf(pair.left, pair.right), pair]))
  const says = new Map(now.map((answer) => [placeOf(answer.left, answer.right), answer]))
  for (const [left, right, said] of given) {
    if (!isOfMatch(left) || says.get(placeOf(left, right))?.said === said) continue
    // taken back while the match was on its way: then the program decides
    const own = byItself.get(placeOf(left, right))
    const pair = byLeft.get(left)
    if (said === 'same') {
      if (pair?.right !== right) continue
      if (own?.result) byLeft.set(left, { ...pair, sure: own.sure, pattern: own.pattern, result: own.result })
      else byLeft.delete(left)
    } else if (own?.result) byLeft.set(left, { left, right, sure: own.sure, pattern: own.pattern, result: own.result, others: 0 })
  }
  const wasGiven = new Set(given.map(([left, right, said]) => placeOf(left, `${said}:${right}`)))
  for (const { left, right, said, sure, pattern } of now) {
    const pair = byLeft.get(left)
    if (said === 'other') { if (pair?.right === right) byLeft.delete(left) }
    else if (pair?.right === right) byLeft.set(left, { ...pair, result: 'same' })
    // said after the match had read its answers. One that it was given and did not find is about a record that is gone
    else if (!wasGiven.has(placeOf(left, `same:${right}`))) byLeft.set(left, { left, right, sure, pattern, result: 'same', others: 0 })
  }
  const later = new Set(old.flatMap((pair) => (pair.later ? [placeOf(pair.left, pair.right)] : [])))
  return [...byLeft.values()].map((pair) => {
    const answer = says.get(placeOf(pair.left, pair.right))
    return { ...pair, answer: answer?.said === 'same' ? answer.id : null, later: pair.result === 'look' && later.has(placeOf(pair.left, pair.right)) }
  })
}
