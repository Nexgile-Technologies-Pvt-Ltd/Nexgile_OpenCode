/**
 * Who ticked which line of what an item is done when (WRK-3, docs/specs/work-items.md). A person ticks a line, in the web app
 * and for themselves: the route takes no token, no agent has a tool for it, and a test that passes or a merged pull request ticks
 * nothing. A tick is for the words that the person read, so a line that says something else by now is not ticked, and one that gets
 * its old words back is ticked again.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemLine, WorkItemTick } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { wordingKey } from '../rule-certainty.ts'
import { criterionIdOf, requireLine, specLinesOf } from './lines.ts'
import { readItem, type WorkItemRow } from './records.ts'
import { recordTick, type WorkItemActor, type WorkItemsContext } from './service.ts'

/** The lines of the item that somebody ticked: its own first, then the criteria, in the order of the item. */
export async function ticksOfItem(tx: OrgTx, row: Pick<WorkItemRow, 'id' | 'acceptance'>, criteria: ReadonlyArray<{ id: string; text: string | null }>): Promise<WorkItemTick[]> {
  const rows = await tx.named('specs.work_items.ticks')<{ criterion: string; key: string; userId: string | null; name: string | null; at: Date }>`
    select t.criterion, t.words_key as "key", t.ticked_by as "userId", u.display_name as "name", t.ticked_at as "at"
    from work_item_ticks t left join users u on u.id = t.ticked_by where t.org_id = ${tx.orgId} and t.work_item_id = ${row.id}`
  if (rows.length === 0) return []
  const byLine = new Map(rows.map((r) => [`${r.criterion}\n${r.key}`, r]))
  const lines = [...new Set(row.acceptance)].map((text) => ({ criterion: null as string | null, text: text as string | null }))
  return [...lines, ...criteria.map((c) => ({ criterion: c.id as string | null, text: c.text }))].flatMap(({ criterion, text }) => {
    const tick = text === null ? undefined : byLine.get(`${criterion ?? ''}\n${wordingKey(text)}`)
    return tick && text !== null ? [{ criterion, text, by: tick.userId ? { id: tick.userId, name: tick.name } : null, at: tick.at.toISOString() }] : []
  })
}

/** A person ticks a line, or takes the tick off. Doing it twice, or two people at once, leaves the first one's tick and says it once. */
export async function tickLine(tx: OrgTx, c: WorkItemsContext, actor: WorkItemActor, itemId: string, line: WorkItemLine, isTicked: boolean): Promise<WorkItemRow> {
  if (actor.source !== 'person') throw new ApiError('forbidden', 'Only a person ticks a line.')
  // one change of the item at a time: the line is the one that is there when the tick is kept
  const row = await readItem(tx, itemId, { forUpdate: true })
  if (!row) throw new ApiError('not_found')
  const spec = line.criterion !== null && row.specId ? ((await specLinesOf(tx, [row.specId])).get(row.specId) ?? null) : null
  const key = requireLine(row, line, spec)
  const criterion = line.criterion ?? ''
  const changed = isTicked
    ? await tx.named('specs.work_items.tick')`
        insert into work_item_ticks (org_id, work_item_id, criterion, words_key, ticked_by, ticked_at)
        values (${tx.orgId}, ${row.id}, ${criterion}, ${key}, ${actor.userId}::uuid, ${new Date(c.now())}) on conflict do nothing returning criterion`
    : await tx.named('specs.work_items.untick')`
        delete from work_item_ticks where org_id = ${tx.orgId} and work_item_id = ${row.id} and criterion = ${criterion} and words_key = ${key} returning criterion`
  if (changed.length === 0) return row
  // the history names the place, not the words: what the lines say is the team's text (`historyValue`)
  const place = line.criterion !== null && spec ? criterionIdOf(line.criterion, spec) : `#${row.acceptance.findIndex((text) => wordingKey(text) === key) + 1}`
  await recordTick(tx, c, actor, row, place, isTicked)
  return row
}

