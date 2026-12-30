/**
 * The sheets beside a conversation (TLK-1), with every version of them. Title and content are encrypted with the key of the case before they come here.
 * Every function that writes holds the conversation first, as everywhere.
 */
import { all, one, type AreaTx, partOf, sqlOf } from './internal.ts'

export type SheetKindInStore = 'page' | 'chart' | 'table' | 'document' | 'diagram' | 'picture' | 'code'

export interface NewSheetVersion {
  conversationId: string
  /** Null: it is the first version of a new sheet. */
  number: number | null
  kind: SheetKindInStore
  by: 'agent' | 'person'
  /** The version that it was made from. Null for the first one. */
  basedOn: number | null
  /** The newest version that whoever makes this one has seen. Left out: whatever the newest one is, this one comes behind it. */
  newest?: number
  isForAll: boolean
  runId: string
  turn: number
  requestKey: string
  head: Uint8Array
  body: Uint8Array
  digest: string
  size: number
  rests: readonly string[]
  at: Date
  mostSheets: number
  mostVersions: number
}

/** Without what stands in it. */
export interface SheetHeadRow {
  conversationId: string
  number: number
  version: number
  kind: SheetKindInStore
  by: 'agent' | 'person'
  basedOn: number | null
  isForAll: boolean
  runId: string
  turn: number
  head: Uint8Array
  digest: string
  size: number
  rests: string[]
  madeAt: Date
}
export interface SheetRow extends SheetHeadRow {
  body: Uint8Array
}

type Raw<Row extends SheetHeadRow> = Omit<Row, 'rests'> & { rests: string }
const toHead = <Row extends SheetHeadRow>({ head, rests, ...row }: Raw<Row>) => ({ ...row, head: new Uint8Array(head), rests: JSON.parse(rests) as string[] })
const toRow = (raw: Raw<SheetRow>): SheetRow => ({ ...toHead<SheetRow>(raw), body: new Uint8Array(raw.body) }) as SheetRow

const columns = (tx: AreaTx) => partOf(tx)`
  s.conversation_id as "conversationId", s.number, s.version, s.kind, s.made_by as "by", s.based_on as "basedOn", s.is_for_all as "isForAll", s.run_id as "runId", s.turn, s.head, s.digest, s.size, s.rests::text as rests, s.made_at as "madeAt"`

export type SheetKept = { kind: 'kept'; row: SheetHeadRow; isNew: boolean } | { kind: 'gone' | 'no_such_sheet' | 'too_many_sheets' | 'too_many_versions' } | { kind: 'changed'; newest: number }

/** Keeps the next version. The same `requestKey` again gives the one that is there. `gone`: the conversation takes nothing any more, or its message is deleted. */
export async function addSheetVersion(tx: AreaTx, sheet: NewSheetVersion): Promise<SheetKept> {
  const sql = sqlOf(tx)
  const { conversationId, kind, by, basedOn, newest, isForAll, runId, turn, requestKey, head, body, digest, size, rests, at, mostSheets, mostVersions } = sheet
  const [held] = await sql<{ state: string; sheets: number }>`select state, sheets from conversations where area_id = ${tx.area} and id = ${conversationId} for update`
  if (!held || held.state === 'deleting') return { kind: 'gone' }
  const there = one(await sql<{ number: number; version: number }>`select number, version from conversation_sheets where area_id = ${tx.area} and conversation_id = ${conversationId} and request_key = ${requestKey}`)
  if (there) return { kind: 'kept', row: (await getSheetHead(tx, conversationId, there.number, there.version))!, isNew: false }
  // what belongs to a message goes with it, so nothing is written for one that is deleted already
  if ((await sql`select 1 from conversation_turns where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${turn}`).length === 0) return { kind: 'gone' }
  let { number } = sheet
  let version = 1
  if (number === null) {
    const [count] = await sql<{ count: number }>`select count(distinct number)::int as count from conversation_sheets where area_id = ${tx.area} and conversation_id = ${conversationId}`
    if (count!.count >= mostSheets) return { kind: 'too_many_sheets' }
    number = held.sheets + 1
    await sql`update conversations set sheets = ${number} where area_id = ${tx.area} and id = ${conversationId}`
  } else {
    const [last] = await sql<{ version: number | null; count: number }>`select max(version) as version, count(*)::int as count from conversation_sheets where area_id = ${tx.area} and conversation_id = ${conversationId} and number = ${number}`
    if (last!.version === null) return { kind: 'no_such_sheet' }
    if (newest !== undefined && last!.version !== newest) return { kind: 'changed', newest: last!.version }
    if (last!.count >= mostVersions) return { kind: 'too_many_versions' }
    version = last!.version + 1
  }
  await sql`
    insert into conversation_sheets (area_id, conversation_id, number, version, kind, made_by, based_on, is_for_all, run_id, turn, request_key, head, body, digest, size, rests, made_at)
    values (${tx.area}, ${conversationId}, ${number}, ${version}, ${kind}, ${by}, ${basedOn}, ${isForAll}, ${runId}, ${turn}, ${requestKey}, ${head}, ${body}, ${digest}, ${size}, ${JSON.stringify(rests)}::text::jsonb, ${at})`
  return { kind: 'kept', row: (await getSheetHead(tx, conversationId, number, version))!, isNew: true }
}

async function getSheetHead(tx: AreaTx, conversationId: string, number: number, version: number): Promise<SheetHeadRow | null> {
  const row = one(await sqlOf(tx)<Raw<SheetHeadRow>>`select ${columns(tx)} from conversation_sheets s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} and s.number = ${number} and s.version = ${version}`)
  return row && toHead(row)
}

/** One version, or the newest one. */
export async function getSheet(tx: AreaTx, conversationId: string, number: number, version?: number): Promise<SheetRow | null> {
  const which = version === undefined ? partOf(tx)`` : partOf(tx)`and s.version = ${version}`
  const row = one(await sqlOf(tx)<Raw<SheetRow>>`
    select ${columns(tx)}, s.body from conversation_sheets s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} and s.number = ${number} ${which} order by s.version desc limit 1`)
  return row && toRow(row)
}

/** All versions of all sheets of a conversation, or of one, in their order. Nothing of what stands in them. */
export async function listSheets(tx: AreaTx, conversationId: string, number?: number): Promise<SheetHeadRow[]> {
  const which = number === undefined ? partOf(tx)`` : partOf(tx)`and s.number = ${number}`
  return all(await sqlOf(tx)<Raw<SheetHeadRow>>`select ${columns(tx)} from conversation_sheets s where s.area_id = ${tx.area} and s.conversation_id = ${conversationId} ${which} order by s.number, s.version`).map(toHead)
}

/** Those that are bound to this run, for whoever copies or looks for what is kept of a person. */
export async function listSheetsOfRun(tx: AreaTx, runId: string): Promise<Array<SheetRow & { personId: string }>> {
  const rows = await sqlOf(tx)<Raw<SheetRow> & { personId: string }>`
    select ${columns(tx)}, s.body, c.person_id as "personId" from conversation_sheets s join conversations c on c.area_id = s.area_id and c.id = s.conversation_id where s.area_id = ${tx.area} and s.run_id = ${runId} order by s.number, s.version`
  return all(rows).map(({ personId, ...row }) => ({ ...toRow(row), personId }))
}
