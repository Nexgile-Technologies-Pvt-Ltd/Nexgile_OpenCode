/**
 * Who has said no to what agents do with them (docs/agents/said-no.md), by the prints of an address, a telephone number or the number of a customer.
 * No name stands here. What was written is encrypted, and only `../said-no` opens it, when it gets another key.
 */
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, type AreaTx, one, pageSize, partOf, sqlOf } from './internal.ts'

/**
 * `decide`: no program decides about them alone, so a person looks at each action first. `write`: no agent writes to them. `use`: no agent does anything
 * about them.
 */
export const SAID_NO_TO = ['decide', 'write', 'use', 'died'] as const
export type SaidNoTo = (typeof SAID_NO_TO)[number]
export const MARK_KINDS = ['email', 'phone', 'number'] as const
export type MarkKind = (typeof MARK_KINDS)[number]

export interface SaidNoRow {
  number: number
  what: SaidNoTo
  /** By what they are known, in the order in which it was written. Empty when it is over: then nothing of it is left. */
  kinds: MarkKind[]
  request: number | null
  notedBy: string
  notedAt: Date
  endedBy: string | null
  /** Null: it holds. */
  endedAt: Date | null
}
const columns = (tx: AreaTx) => partOf(tx)`
  n.number, n.what, n.request, n.noted_by as "notedBy", n.noted_at as "notedAt", n.ended_by as "endedBy", n.ended_at as "endedAt",
  (select coalesce(json_agg(m.kind order by m.mark), '[]'::json)::text from said_no_marks m where m.area_id = n.area_id and m.number = n.number) as kinds`
type Raw = Omit<SaidNoRow, 'kinds'> & { kinds: string }
const rowOf = ({ kinds, ...row }: Raw): SaidNoRow => ({ ...row, kinds: JSON.parse(kinds) as MarkKind[] })

export interface NewMark { kind: MarkKind; prints: readonly string[]; written: Encrypted }
/** The caller holds the area (`holdArea`), so two at the same moment get two numbers. */
export async function addSaidNo(tx: AreaTx, { what, request, notedBy, at, marks }: Pick<SaidNoRow, 'what' | 'request' | 'notedBy'> & { at: Date; marks(number: number): readonly NewMark[] }): Promise<number> {
  const sql = sqlOf(tx)
  const number = one(await sql<{ next: number }>`select coalesce(max(number), 0) + 1 as next from said_no where area_id = ${tx.area}`)!.next
  await sql`insert into said_no (area_id, number, what, request, noted_by, noted_at) values (${tx.area}, ${number}, ${what}, ${request}, ${notedBy}, ${at})`
  for (const [index, { kind, prints, written }] of marks(number).entries()) {
    await sql`insert into said_no_marks (area_id, number, mark, kind, written, key_id) values (${tx.area}, ${number}, ${index + 1}, ${kind}, ${written.ciphertext}, ${written.keyId})`
    await putPrints(tx, number, index + 1, prints)
  }
  return number
}
async function putPrints(tx: AreaTx, number: number, mark: number, prints: readonly string[]): Promise<void> {
  await sqlOf(tx)`
    insert into said_no_prints (area_id, print, number, mark) select ${tx.area}, one.print, ${number}, ${mark} from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) one (print) on conflict do nothing`
}

export async function getSaidNo(tx: AreaTx, number: number, { hold = false }: { hold?: boolean } = {}): Promise<SaidNoRow | null> {
  const part = partOf(tx)
  const found = one(await sqlOf(tx)<Raw>`select ${columns(tx)} from said_no n where n.area_id = ${tx.area} and n.number = ${number} ${hold ? part`for no key update` : part``}`)
  return found && rowOf(found)
}

/** What was written of an open one, in its order: for the note beside the database, which holds it for a restore (`../recovery/changes-since.ts`). */
export async function listMarksOf(tx: AreaTx, number: number): Promise<Array<Encrypted & { mark: number; kind: MarkKind }>> {
  return all(await sqlOf(tx)<Encrypted & { mark: number; kind: MarkKind }>`
    select mark, kind, written as ciphertext, key_id as "keyId" from said_no_marks where area_id = ${tx.area} and number = ${number} order by mark`)
}

export interface SaidNoAsked {
  state: 'open' | 'over'
  what?: SaidNoTo | null
  /** Of this request of a person. */
  request?: number | null
  /** Those with one of these prints. Null: all. */
  prints?: readonly string[] | null
  /** The number of the last one of the page before. */
  after?: number | null
  limit?: number
}
/** The newest in front. */
export async function listSaidNo(tx: AreaTx, { state, what = null, request = null, prints = null, after = null, limit }: SaidNoAsked): Promise<SaidNoRow[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<Raw>`
    select ${columns(tx)} from said_no n where n.area_id = ${tx.area} and ${state === 'open' ? part`n.ended_at is null` : part`n.ended_at is not null`}
      and (${what}::text is null or n.what = ${what}) and (${request}::int is null or n.request = ${request}) and (${after}::int is null or n.number < ${after})
      ${prints === null ? part`` : part`and n.number = any(array(select p.number from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print) join said_no_prints p on p.area_id = ${tx.area} and p.print = asked.print))`}
    order by n.number desc limit ${pageSize(limit, 201)}`).map(rowOf)
}
export async function countSaidNo(tx: AreaTx): Promise<{ open: number; over: number }> {
  return one(await sqlOf(tx)<{ open: number; over: number }>`select (count(*) filter (where ended_at is null))::int as open, (count(*) filter (where ended_at is not null))::int as over from said_no where area_id = ${tx.area}`)!
}
/** Whether anybody has said no to anything here. Asked before each action, so it looks at one line. */
export async function hasSaidNo(tx: AreaTx): Promise<boolean> {
  return (await sqlOf(tx)`select from said_no where area_id = ${tx.area} and ended_at is null limit 1`).length > 0
}

export interface SaidNoHolds { number: number; what: SaidNoTo; print: string }
/** What holds for whoever one of these prints belongs to. */
export async function saidNoOf(tx: AreaTx, prints: readonly string[]): Promise<SaidNoHolds[]> {
  if (prints.length === 0) return []
  return all(await sqlOf(tx)<SaidNoHolds>`
    select n.number, n.what, p.print from jsonb_array_elements_text(${JSON.stringify(prints)}::text::jsonb) asked (print)
      join said_no_prints p on p.area_id = ${tx.area} and p.print = asked.print join said_no n on n.area_id = p.area_id and n.number = p.number
    where n.ended_at is null order by n.number`)
}

/** They have taken it back. By what they were known goes; that there was a no, and from when to when, stays. */
export async function endSaidNo(tx: AreaTx, number: number, by: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update said_no set ended_by = ${by}, ended_at = ${at} where area_id = ${tx.area} and number = ${number} and ended_at is null`
  await sql`delete from said_no_marks where area_id = ${tx.area} and number = ${number}`
}
/** Those that were taken back before then. The last number stays, so that no other one gets it. Gives how many went. */
export async function deleteOldSaidNo(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from said_no where area_id = ${tx.area} and ended_at < ${before} and number < (select max(number) from said_no where area_id = ${tx.area}) returning number`).length
}

export interface MarkSeal extends Encrypted { number: number; mark: number; kind: MarkKind }
export async function takeMarkSeals(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: Pick<MarkSeal, 'number' | 'mark'> | null }): Promise<MarkSeal[]> {
  return all(await sqlOf(tx)<MarkSeal>`
    select number, mark, kind, written as ciphertext, key_id as "keyId" from said_no_marks where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
      and (${after?.number ?? null}::int is null or (number, mark) > (${after?.number ?? null}::int, ${after?.mark ?? null}::int))
    order by number, mark limit ${limit} for no key update skip locked`).map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}
/** The same mark with another key, and with the prints of that key. */
export async function putMarkSeal(tx: AreaTx, { number, mark, ciphertext, keyId }: MarkSeal, prints: readonly string[]): Promise<void> {
  const sql = sqlOf(tx)
  const isHere = (await sql`update said_no_marks set written = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and number = ${number} and mark = ${mark} returning mark`).length > 0
  if (!isHere) return
  await sql`delete from said_no_prints where area_id = ${tx.area} and number = ${number} and mark = ${mark}`
  await putPrints(tx, number, mark, prints)
}
