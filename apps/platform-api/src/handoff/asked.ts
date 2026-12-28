/**
 * What a run is asked to do: its item (or the tasks of its story) as the brief says it, and the lines that have to be true when it is done.
 * The dispatcher gives the lines to the thread; tries.ts finds with them which test case a line that was tried out belongs to.
 */
import type { OrgTx } from '@nexgile/db'
import type { WorkItemCriterion } from '@nexgile/platform-client'
import type { StoryBrief } from '../specs/work-items/brief.ts'
import { acceptanceLinesOf, criteriaOfItem, readItemsByIds, specInfo, subItemsOf, type AcceptanceLine, type SpecInfo, type SubItemView, type WorkItemRow } from '../specs/work-items/records.ts'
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
