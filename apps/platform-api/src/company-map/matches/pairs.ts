/**
 * The pairs of a match that somebody wants to be kept: the two keys of each, how sure it is, and what agreed. They lie in our database up to 500 together, encrypted with the key
 * of the organisation. Each piece is bound to its match and to its row, so a piece of another match, another row or another organisation does not open. There is no digest of a key
 * beside them, because the keys of customers are easy to guess one after the other.
 */
import type { MatchedPair } from '@nexgile/data-across/match'
import type { OrgTx } from '@nexgile/db'
import type { DataEnv } from '../../data-connections/env.ts'
import { textArray } from '../../modules/directory/store.ts'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'

export const PAIRS_LABEL = 'company-match-pairs'
const TOGETHER = 500
type Kept = [left: string, right: string, sure: number, pattern: number, others: number]

/** All pairs of a match anew, in the transaction of the caller. */
export async function putPairs(env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, entryId: string, pairs: readonly MatchedPair[]): Promise<void> {
  await dropPairs(tx, entryId)
  const rows: Array<{ id: string; result: string; pairs: number; value: string }> = []
  for (const result of ['same', 'look'] as const) {
    const of = pairs.filter((pair) => pair.result === result).sort((a, b) => (a.left < b.left ? -1 : a.left > b.left ? 1 : 0))
    for (let from = 0; from < of.length; from += TOGETHER) {
      const some = of.slice(from, from + TOGETHER)
      const id = Bun.randomUUIDv7()
      const text = JSON.stringify(some.map(({ left, right, sure, pattern, others }) => [left, right, sure, pattern, others] satisfies Kept))
      rows.push({ id, result, pairs: some.length, value: Buffer.from(packEncrypted(await env.encryptForOrg(tx, { label: PAIRS_LABEL, id: `${entryId}:${id}` }, text))).toString('base64') })
    }
  }
  for (let from = 0; from < rows.length; from += 50) {
    await tx.named('company_map.match_pairs_in')`
      insert into company_match_pairs (org_id, id, entry_id, result, pairs, pairs_encrypted)
      select ${tx.orgId}, x.id, ${entryId}, x.result, x.pairs, decode(x.value, 'base64') from jsonb_to_recordset((${{ rows: rows.slice(from, from + 50) }}::jsonb) -> 'rows') as x(id uuid, result text, pairs int, value text)`
  }
}
export const dropPairs = (tx: OrgTx, entryId: string) => tx.named('company_map.match_pairs_out')`delete from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId}`

type Piece = { id: string; result: 'same' | 'look'; value: Uint8Array }
async function opened(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, pieces: readonly Piece[]): Promise<MatchedPair[]> {
  const pairs: MatchedPair[] = []
  for (const { id, result, value } of pieces) {
    const text = new TextDecoder().decode(await env.decryptForOrg(tx, { label: PAIRS_LABEL, id: `${entryId}:${id}` }, unpackEncrypted(new Uint8Array(value))))
    for (const [left, right, sure, pattern, others] of JSON.parse(text) as Kept[]) pairs.push({ left, right, sure, result, pattern, others })
  }
  return pairs
}

/** Whoever calls it has looked whether the person may ask both sources. */
export async function keptPairs(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, result?: 'same' | 'look'): Promise<MatchedPair[]> {
  const rows = await tx.named('company_map.match_pairs')<Piece>`
    select id, result, pairs_encrypted as value from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId} and (${result ?? null}::text is null or result = ${result ?? null}::text) order by result, id`
  return opened(env, tx, entryId, rows)
}

/** Some of them, in the order of their keys on the side "from", and how many there are. Only the pieces that hold them are opened. */
export async function keptPage(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, { result, after, limit }: { result: 'same' | 'look'; after: number; limit: number }): Promise<{ pairs: MatchedPair[]; total: number }> {
  const sizes = await tx.named('company_map.match_pairs_sizes')<{ id: string; pairs: number }>`
    select id, pairs from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId} and result = ${result} order by id`
  let total = 0
  const wanted: Array<{ id: string; before: number }> = []
  for (const { id, pairs } of sizes) {
    if (total < after + limit && total + pairs > after) wanted.push({ id, before: total })
    total += pairs
  }
  if (wanted.length === 0) return { pairs: [], total }
  const pieces = await tx.named('company_map.match_pairs_page')<Piece>`
    select id, result, pairs_encrypted as value from company_match_pairs where org_id = ${tx.orgId} and id = any(${textArray(wanted.map(({ id }) => id))}::uuid[]) order by id`
  const begin = after - wanted[0]!.before
  return { pairs: (await opened(env, tx, entryId, pieces)).slice(begin, begin + limit), total }
}
