/** What the answers of each read and action, and the events of each start, usually have in them (docs/agents/changed-systems.md). Counts, and no word of a system. */
import type { Json } from '../contracts/index.ts'
import { sqlOf, type AreaTx } from './internal.ts'

export interface AnswersOf {
  /** The connection of the area. Of an event: an empty text. */
  connection: string
  package: string
  kind: 'read' | 'action' | 'start'
  tool: string
  /** Of the shape that the package names. */
  shape: string
}
export interface AnswersSeen<Counts> {
  fields: Record<string, Counts>
  works: Counts | null
  told: string | null
}

/** Nobody else changes these counts until the end of the transaction. */
export async function lockAnswersSeen<Counts>(tx: AreaTx, of: AnswersOf, at: Date): Promise<AnswersSeen<Counts>> {
  const sql = sqlOf(tx)
  await sql`insert into answers_seen (area_id, connection, package, kind, tool, shape, fields, seen_at)
    values (${tx.area}, ${of.connection}, ${of.package}, ${of.kind}, ${of.tool}, ${of.shape}, '{}', ${at}) on conflict do nothing`
  const [row] = await sql<{ fields: string; works: string | null; told: string | null }>`
    select fields::text as fields, works::text as works, told from answers_seen
    where area_id = ${tx.area} and connection = ${of.connection} and package = ${of.package} and kind = ${of.kind} and tool = ${of.tool} and shape = ${of.shape} for update`
  return { fields: JSON.parse(row!.fields) as Record<string, Counts>, works: row!.works === null ? null : (JSON.parse(row!.works) as Counts), told: row!.told }
}

export async function putAnswersSeen(tx: AreaTx, of: AnswersOf, { fields, works, told }: AnswersSeen<object>, at: Date): Promise<void> {
  await sqlOf(tx)`
    update answers_seen set fields = ${JSON.stringify(fields)}::text::jsonb, works = ${works === null ? null : JSON.stringify(works satisfies object as Json)}::text::jsonb, told = ${told}, seen_at = ${at}
    where area_id = ${tx.area} and connection = ${of.connection} and package = ${of.package} and kind = ${of.kind} and tool = ${of.tool} and shape = ${of.shape}`
}

/** Another version of the package asks with another shape since then: what was said of the one before is over. Gives whether something was. */
export async function endOtherShapes(tx: AreaTx, of: AnswersOf, notSeenSince: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update answers_seen set told = null
    where area_id = ${tx.area} and connection = ${of.connection} and package = ${of.package} and kind = ${of.kind} and tool = ${of.tool} and shape <> ${of.shape} and told is not null and seen_at < ${notSeenSince}
    returning 1`
  return rows.length > 0
}

/** What nobody has asked for since then. Gives how many there were. */
export async function deleteOldAnswersSeen(tx: AreaTx, before: Date): Promise<number> {
  return (await sqlOf(tx)`delete from answers_seen where area_id = ${tx.area} and seen_at < ${before} returning 1`).length
}
