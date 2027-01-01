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
/** What people did with a pair (ONE-4): the answer that says it is one thing, or that somebody wants to look later. */
export interface KeptPair extends MatchedPair {
  answer: string | null
  later: boolean
}
type Mark = null | 'later' | (string & {})
type Kept = [left: string, right: string, sure: number, pattern: number, others: number, mark?: Mark]
const inText = (pairs: readonly KeptPair[]): string =>
  JSON.stringify(pairs.map(({ left, right, sure, pattern, others, answer, later }) => { const mark = answer ?? (later ? 'later' : null); return (mark === null ? [left, right, sure, pattern, others] : [left, right, sure, pattern, others, mark]) satisfies Kept }))
const outOfText = (text: string, result: MatchedPair['result']): KeptPair[] =>
  (JSON.parse(text) as Kept[]).map(([left, right, sure, pattern, others, mark = null]) => ({ left, right, sure, result, pattern, others, answer: mark === 'later' ? null : mark, later: mark === 'later' }))

/** All pairs of a match anew, in the transaction of the caller. */
export async function putPairs(env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, entryId: string, pairs: readonly KeptPair[]): Promise<void> {
  await dropPairs(tx, entryId)
  const rows: PieceIn[] = []
  for (const result of ['same', 'look'] as const) {
    const of = pairs.filter((pair) => pair.result === result).sort((a, b) => (a.left < b.left ? -1 : a.left > b.left ? 1 : 0))
    for (let from = 0; from < of.length; from += TOGETHER) {
      rows.push(await sealedPiece(env, tx, entryId, Bun.randomUUIDv7(), result, of.slice(from, from + TOGETHER)))
    }
  }
  await insertPieces(tx, entryId, rows)
}
type PieceIn = { id: string; result: string; pairs: number; value: string }
const sealedPiece = async (env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, entryId: string, id: string, result: string, pairs: readonly KeptPair[]): Promise<PieceIn> =>
  ({ id, result, pairs: pairs.length, value: Buffer.from(packEncrypted(await env.encryptForOrg(tx, { label: PAIRS_LABEL, id: `${entryId}:${id}` }, inText(pairs)))).toString('base64') })
async function insertPieces(tx: OrgTx, entryId: string, rows: readonly PieceIn[]): Promise<void> {
  for (let from = 0; from < rows.length; from += 50) {
    await tx.named('company_map.match_pairs_in')`
      insert into company_match_pairs (org_id, id, entry_id, result, pairs, pairs_encrypted)
      select ${tx.orgId}, x.id, ${entryId}, x.result, x.pairs, decode(x.value, 'base64') from jsonb_to_recordset((${{ rows: rows.slice(from, from + 50) }}::jsonb) -> 'rows') as x(id uuid, result text, pairs int, value text)`
  }
}
export const dropPairs = (tx: OrgTx, entryId: string) => tx.named('company_map.match_pairs_out')`delete from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId}`

type Piece = { id: string; result: 'same' | 'look'; value: Uint8Array }
const openedPiece = async (env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, { id, result, value }: Piece): Promise<KeptPair[]> =>
  outOfText(new TextDecoder().decode(await env.decryptForOrg(tx, { label: PAIRS_LABEL, id: `${entryId}:${id}` }, unpackEncrypted(new Uint8Array(value)))), result)
async function opened(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, pieces: readonly Piece[]): Promise<KeptPair[]> {
  const pairs: KeptPair[] = []
  for (const piece of pieces) for (const pair of await openedPiece(env, tx, entryId, piece)) pairs.push(pair)
  return pairs
}

/** Whoever calls it has looked whether the person may ask both sources. */
export async function keptPairs(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, result?: 'same' | 'look'): Promise<KeptPair[]> {
  const rows = await tx.named('company_map.match_pairs')<Piece>`
    select id, result, pairs_encrypted as value from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId} and (${result ?? null}::text is null or result = ${result ?? null}::text) order by result, id`
  return opened(env, tx, entryId, rows)
}

/** Some of them, in the order of their keys on the side "from", and how many there are. Only the pieces that hold them are opened. */
export async function keptPage(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, { result, after, limit }: { result: 'same' | 'look'; after: number; limit: number }): Promise<{ pairs: KeptPair[]; total: number }> {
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

// ── one pair (ONE-4) ─────────────────────────────────────────────────────────

export interface PlaceOfPair {
  pair: KeptPair
  piece: string
  /** All pairs of this piece, in their order. */
  among: KeptPair[]
}
/** The kept pair of a record of the side "from", whoever its partner is. Those to look at are opened first, because there are fewer of them and somebody looks at them. Null: it has none. */
export async function pairOf(env: Pick<DataEnv, 'decryptForOrg'>, tx: OrgTx, entryId: string, left: string): Promise<PlaceOfPair | null> {
  for (const result of ['look', 'same'] as const) {
    const pieces = await tx.named('company_map.match_pairs_of')<Piece>`
      select id, result, pairs_encrypted as value from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId} and result = ${result} order by id`
    for (const piece of pieces) {
      const among = await openedPiece(env, tx, entryId, piece)
      const pair = among.find((one) => one.left === left)
      if (pair) return { pair, piece: piece.id, among }
    }
  }
  return null
}
/** The same piece with other pairs in it. An empty one goes. */
export async function putPiece(env: Pick<DataEnv, 'encryptForOrg'>, tx: OrgTx, entryId: string, id: string, result: 'same' | 'look', pairs: readonly KeptPair[]): Promise<void> {
  if (pairs.length === 0) {
    await tx.named('company_map.match_pairs_piece_out')`delete from company_match_pairs where org_id = ${tx.orgId} and id = ${id}`
    return
  }
  const { value } = await sealedPiece(env, tx, entryId, id, result, pairs)
  await tx.named('company_map.match_pairs_piece')`update company_match_pairs set pairs = ${pairs.length}, pairs_encrypted = decode(${value}, 'base64') where org_id = ${tx.orgId} and id = ${id}`
}
/** One more pair, in the last piece that has room for it. */
export async function addPair(env: Pick<DataEnv, 'encryptForOrg' | 'decryptForOrg'>, tx: OrgTx, entryId: string, pair: KeptPair): Promise<void> {
  const [piece] = await tx.named('company_map.match_pairs_with_room')<Piece>`
    select id, result, pairs_encrypted as value from company_match_pairs where org_id = ${tx.orgId} and entry_id = ${entryId} and result = ${pair.result} and pairs < ${TOGETHER} order by id desc limit 1`
  if (piece) await putPiece(env, tx, entryId, piece.id, pair.result, [...(await openedPiece(env, tx, entryId, piece)), pair])
  else await insertPieces(tx, entryId, [await sealedPiece(env, tx, entryId, Bun.randomUUIDv7(), pair.result, [pair])])
}
