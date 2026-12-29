/**
 * Done while something it waits for is not (no React, so the tests read it directly). An item can be set to Done whatever
 * it waits for: the person decides, and a merged pull request or a ticket sets it without asking. But a person who does
 * it by hand is told first (`DoneWaitsDialog.tsx`), on the item's page, in the table, on the board and in a bulk edit.
 *
 * On the new screens they are told of the lines of Done when too (WRK-3): those that no test checks and nobody ticked, and those
 * with a failed test.
 */
import { LINE_TEST_LIMITS, WORK_ITEM_QUERY_LIMITS, type PlatformClient, type WorkItemListItem, type WorkItemStatus } from '@nexgile/platform-client'
import { openLinesOf, type OpenLine } from './line-tests'

/** An item that somebody waits for; `statusName` is the project's own name for its status (WI-4). */
type OpenItem = { key: string; status: WorkItemStatus; statusName?: string | null }

/** An item with what it still waits for. */
export interface OpenWaits {
  key: string
  /** Items it waits for that are neither Done nor Canceled. */
  items: OpenItem[]
  /** SGN-5: open requests to other projects. */
  requests: number
  /** WRK-3: the lines without a test, or with a failed one. */
  lines?: OpenLine[]
}

type WithWaits = { key: string; waitsFor?: readonly OpenItem[]; openRequests?: number }

/** Asks the person; resolves whether the items are set to Done anyway. */
export type ConfirmDone = (waits: readonly OpenWaits[]) => Promise<boolean>

/** The items that still wait for something. `together`: set to Done in the same change, so nothing waits for them. */
export function openWaitsOf(items: readonly WithWaits[], together: ReadonlySet<string> = new Set()): OpenWaits[] {
  return items.flatMap((item) => {
    const open = (item.waitsFor ?? []).filter((w) => w.status !== 'done' && w.status !== 'canceled' && !together.has(w.key)).map(({ key, status, statusName }) => ({ key, status, ...(statusName ? { statusName } : {}) }))
    const requests = item.openRequests ?? 0
    return open.length > 0 || requests > 0 ? [{ key: item.key, items: open, requests }] : []
  })
}

type Client = Pick<PlatformClient, 'call'>

const partsOf = <I>(items: readonly I[], size: number): I[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, n) => items.slice(n * size, (n + 1) * size))

/** What the items wait for. A table may not hold it, and what a row holds of another item can be old. When it cannot be read, what the page has is used, and the change itself then says what is wrong. */
async function readWaits(client: Client, scope: { orgId: string; projectId: string | null }, items: ReadonlyArray<WithWaits & { id: string }>, signal?: AbortSignal): Promise<OpenWaits[]> {
  const together = new Set(items.map((i) => i.key))
  const size = WORK_ITEM_QUERY_LIMITS.valuesPerFilter
  try {
    const pages = await Promise.all(
      partsOf(items, size).map((part) => {
        const query = { id: part.map((i) => i.id), fields: ['waitsFor' as const], limit: size }
        const opts = signal ? { signal } : {}
        return scope.projectId
          ? client.call('specs.workItems.list', { params: { orgId: scope.orgId, projectId: scope.projectId }, query }, opts)
          : client.call('specs.workItems.myWork', { params: { orgId: scope.orgId }, query }, opts)
      }),
    )
    const read = new Map<string, WorkItemListItem>(pages.flatMap((p) => p.items.map((i) => [i.id, i] as const)))
    return openWaitsOf(items.map((i) => read.get(i.id) ?? i), together)
  } catch {
    return openWaitsOf(items, together)
  }
}

/** The open lines of each item, by its id. Without an answer nothing is said of them: a test is no reason to hold somebody up. */
async function readOpenLines(client: Client, orgId: string, items: ReadonlyArray<{ id: string; projectId: string }>, signal?: AbortSignal): Promise<Map<string, OpenLine[]>> {
  const asked = [...Map.groupBy(items, (i) => i.projectId)].flatMap(([projectId, of]) => partsOf(of, LINE_TEST_LIMITS.itemsPerRead).map((part) => ({ projectId, item: part.map((i) => i.id) })))
  const answers = await Promise.all(asked.map(({ projectId, item }) => client.call('specs.lineTests.list', { params: { orgId, projectId }, query: { item, parts: 'true' } }, signal ? { signal } : {}).then((answer) => answer.items, () => [])))
  return new Map(answers.flat().map((item) => [item.itemId, openLinesOf(item.lines)]))
}

/**
 * What the items wait for, read now. `withLines`: the lines of Done when too, for a project whose tests this person sees.
 */
export async function readOpenWaits(
  client: Client,
  scope: { orgId: string; projectId: string | null },
  items: ReadonlyArray<WithWaits & { id: string; projectId?: string }>,
  { signal, withLines = false }: { signal?: AbortSignal; withLines?: boolean } = {},
): Promise<OpenWaits[]> {
  const placed = items.flatMap((i) => (i.projectId ?? scope.projectId ? [{ id: i.id, projectId: (i.projectId ?? scope.projectId)! }] : []))
  const [waits, lines] = await Promise.all([readWaits(client, scope, items, signal), withLines ? readOpenLines(client, scope.orgId, placed, signal) : new Map<string, OpenLine[]>()])
  const waiting = new Map(waits.map((one) => [one.key, one]))
  return items.flatMap(({ id, key }) => {
    const [open, wait] = [lines.get(id) ?? [], waiting.get(key)]
    return open.length > 0 ? [{ ...(wait ?? { key, items: [], requests: 0 }), lines: open }] : wait ? [wait] : []
  })
}
