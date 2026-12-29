/**
 * What a cloud run found out about the lines that an item is done when (CWK-4), for the item itself: which of its lines the last try in the
 * running application was about, and whether they hold. `asked.ts` finds for a run what each of its tried lines is of; this begins with
 * the item, so the lines stand in the item with what is known of them (`testing/line-tests.ts`).
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_TRY_LIMITS, type CloudRunTryLine, type LineTried } from '@nexgile/platform-client'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import { PART_OF_IT } from '../specs/work-items/records.ts'
import { uuidArray } from '../testing/store.ts'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether a line that was tried is `line` as it is worded now: the runner tells it in one line, cut when it is long, with secrets masked. */
export function isLine(told: string, line: string): boolean {
  const [a, b] = [oneLine(told), oneLine(workItemSyncText(line, 10_000))]
  const cut = a.endsWith('…') ? a.slice(0, -1).trimEnd() : [...a].length >= CLOUD_RUN_TRY_LIMITS.lineChars ? a : null
  return a === b || (!!cut && b.startsWith(cut))
}

/** The last try of an item's change that still says something of it. */
export interface TriedItem {
  item: string
  runId: string
  at: string
  lines: CloudRunTryLine[]
}

/**
 * The last time that the change of each item was tried out in the running application. An item has none while that goes on or a change
 * was asked for since, when files were changed after it, and when the pull request was closed without being merged.
 */
export async function lastTries(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, TriedItem>> {
  if (itemIds.length === 0) return new Map()
  const rows = await tx.named('handoff.tries.of_items')<Omit<TriedItem, 'at'> & { at: Date }>`
    select x.item, t.run_id as "runId", t.tried_at as at, t.lines
    from unnest(${uuidArray(itemIds)}::uuid[]) as x(item)
    cross join lateral (
      select t.run_id, t.round, t.tried_at, t.lines, r.round as now, r.pr_url
      from work_item_runs r join work_item_run_tries t on t.org_id = r.org_id and t.run_id = r.id
      where r.org_id = ${tx.orgId} and t.state = 'tried' and r.id in (
        select id from work_item_runs where org_id = ${tx.orgId} and work_item_id = x.item
        union all select run_id from work_item_run_items where org_id = ${tx.orgId} and item_id = x.item)
      order by t.tried_at desc, t.run_id desc limit 1) t
    join work_item_run_steps s on s.org_id = ${tx.orgId} and s.run_id = t.run_id and s.round = t.round and s.step = 'try'
    where t.round = t.now and s.state in ('done', 'failed') and s.reason is distinct from 'try_outdated'
      and not exists (
        select 1 from work_item_links l where l.org_id = ${tx.orgId} and l.item_id = x.item and l.kind = 'pull_request' and l.unlinked_at is null and l.ref->>'state' = 'closed'
          and lower(regexp_replace(l.ref->>'url', '^https?://[^/]+|/+$', '', 'g')) = lower(regexp_replace(t.pr_url, '^https?://[^/]+|/+$', '', 'g')))`
  return new Map(rows.map((row) => [row.item, { ...row, at: row.at.toISOString() }]))
}

/**
 * What the last try says of a line of the item, as it is worded now. Null for a line that nobody tried or could try, or that has other
 * words since. Of a criterion of which the run did a part (its name then says so), it says that only with `parts`.
 */
export function triedOf(tried: TriedItem | undefined, itemKey: string, line: { criterion: string | null; text: string | null }, parts = false): LineTried | null {
  const { text, criterion } = line
  if (!tried || text === null) return null
  const names = criterion === null ? [text, `${itemKey}: ${text}`] : [`${criterion} ${text}`]
  const isPart = (told: string) => criterion !== null && told.startsWith(`${criterion} (${PART_OF_IT}`)
  const whole = (told: string) => (parts && isPart(told) ? `${criterion}${told.slice(told.indexOf(')') + 1)}` : told)
  const about = tried.lines.filter((told) => names.some((name) => isLine(whole(told.text), name)))
  const says = about.find((told) => told.result === 'does_not_hold') ?? about.find((told) => told.result === 'could_not_try') ?? about[0]
  return !says || says.result === 'could_not_try' ? null : { result: says.result, sentence: says.sentence, at: tried.at, runId: tried.runId, ...(isPart(says.text) ? { part: true as const } : {}) }
}
