/**
 * What a run is asked to do: its item (or the tasks of its story) as the brief says it, and the lines that have to be true when it is done.
 * The dispatcher gives the lines to the thread; with them is found which test case a line that was tried out belongs to, for its result
 * (tries.ts) and for the pull request (pull-request-text.ts).
 */
import type { OrgTx } from '@nexgile/db'
import { CLOUD_RUN_TRY_LIMITS, testCaseKey, type CloudRunTryLine, type WorkItemCriterion } from '@nexgile/platform-client'
import { workItemSyncText } from '@nexgile/shared/threads/work-items'
import type { StoryBrief } from '../specs/work-items/brief.ts'
import { acceptanceLinesOf, criteriaOfItem, readItemsByIds, specInfo, subItemsOf, type AcceptanceLine, type SpecInfo, type SubItemView, type WorkItemRow } from '../specs/work-items/records.ts'
import { activeCasesOf } from '../testing/line-tests.ts'
import { uuidArray } from '../testing/store.ts'
import { itemIdsOf, type RunRow } from './store.ts'
import { storyBriefOf } from './stories.ts'

export interface Asked {
  /** The items that the run does. */
  items: WorkItemRow[]
  /** The one that its brief is about. */
  item: WorkItemRow
  spec: SpecInfo | null
  story: StoryBrief | null
  criteria: readonly WorkItemCriterion[]
  subItems: readonly SubItemView[]
  lines: AcceptanceLine[]
}

/** Null when none of its items is there any more. */
export async function askedOf(tx: OrgTx, run: Pick<RunRow, 'workItemId' | 'moreItems' | 'storyId' | 'storyTitle'>): Promise<Asked | null> {
  const ids = itemIdsOf(run)
  const rows = await readItemsByIds(tx, ids)
  const items = ids.flatMap((id) => rows.find((row) => row.id === id) ?? [])
  // a story's run is about the first of its tasks that is left; the others may have been finished while it waited
  const item = (run.storyId === null ? undefined : items.find((row) => row.status !== 'done' && row.status !== 'canceled')) ?? items[0]
  if (!item) return null
  const spec = item.specId ? await specInfo(tx, item.specId) : null
  const story = run.storyId === null ? null : await storyBriefOf(tx, spec, { id: run.storyId, title: run.storyTitle ?? run.storyId }, item, items)
  const criteria = story ? story.criteria : await criteriaOfItem(tx, spec, item)
  const subItems = story ? story.tasks : await subItemsOf(tx, spec, item)
  return { items, item, spec, story, criteria, subItems, lines: acceptanceLinesOf({ id: item.id, specId: spec?.id ?? null, criteria, acceptance: story ? [] : item.acceptance }, subItems) }
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** Whether a line that was tried is `line` as it is worded now: the runner tells it in one line, cut when it is long, with secrets masked. */
export function isLine(told: string, line: string): boolean {
  const [a, b] = [oneLine(told), oneLine(workItemSyncText(line, 10_000))]
  const cut = a.endsWith('…') ? a.slice(0, -1).trimEnd() : [...a].length >= CLOUD_RUN_TRY_LIMITS.lineChars ? a : null
  return a === b || (!!cut && b.startsWith(cut))
}

/** For each line that was tried, what it is of: by its number while its words still fit, else by its words when only one fits. */
export function sourcesOf(tried: readonly Pick<CloudRunTryLine, 'line' | 'text'>[], lines: readonly AcceptanceLine[]): Array<AcceptanceLine['of']> {
  return tried.map(({ line, text }) => {
    const there = lines[line - 1]
    if (there && isLine(text, there.text)) return there.of
    const alike = lines.filter((l) => isLine(text, l.text))
    return alike.length === 1 ? alike[0]!.of : null
  })
}

/** For each line that was tried, the test cases that check it as it is worded now (`TC-12`), by their numbers. */
export async function testsOfTried(tx: OrgTx, run: Parameters<typeof askedOf>[1], tried: readonly Pick<CloudRunTryLine, 'line' | 'text'>[]): Promise<string[][]> {
  const sources = sourcesOf(tried, (await askedOf(tx, run))?.lines ?? [])
  const cases = await activeCasesOf(tx, sources.filter((of) => of !== null))
  const ids = [...new Set(cases.flat())]
  const rows = ids.length === 0 ? [] : await tx.named('handoff.tries.cases')<{ id: string; number: number }>`select id, number from test_cases where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  const numbers = new Map(rows.map((row) => [row.id, row.number]))
  let next = 0
  return sources.map((of) => (of === null ? [] : cases[next++]!.flatMap((id) => numbers.get(id) ?? []).sort((a, b) => a - b).map(testCaseKey)))
}
