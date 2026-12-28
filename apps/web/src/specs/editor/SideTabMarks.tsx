/**
 * What a tab of the panel says while another one is open (PGE-3): how many things are open in it, that something is new there, or
 * that the person wrote something that is not sent. The component that knows gives it with `useSideTabMark`; the frame draws it on
 * the tab, and on the button at the folded edge.
 */
import { createContext, useContext } from 'react'
import { PencilLine } from 'lucide-react'
import { useGiven, usePageList, type PageList } from './page-list'
import type { SideTab } from './side-panel-places'

export interface SideTabMark {
  /** Open things, as a number; none is drawn for 0. */
  count?: number
  /** Something came that the person has not seen: a dot, or the number in another colour. */
  isNew?: boolean
  /** The person wrote something here and did not send it: a pencil. */
  isUnsent?: boolean
  /** What the mark says, for who hears the page and as the hint of the tab. */
  words: string
}
type Given = SideTabMark & { id: SideTab }
export type SideTabMarkList = PageList<Given>

export const SideTabMarksContext = createContext<SideTabMarkList | null>(null)

/** `mark` null: nothing to say. Each tab has one component that says it. */
export function useSideTabMark(tab: SideTab, mark: SideTabMark | null): void {
  const says = mark !== null && ((mark.count ?? 0) > 0 || mark.isNew === true || mark.isUnsent === true)
  useGiven(useContext(SideTabMarksContext), tab, [says && { ...mark, id: tab }])
}

export function useSideTabMarks(list: SideTabMarkList): ReadonlyMap<SideTab, SideTabMark> {
  return new Map(usePageList(list).map((mark) => [mark.id, mark]))
}

/** From here on the exact number says no more than that there are many. */
const COUNT_MAX = 99

export function TabMark({ mark }: { mark: SideTabMark | undefined }) {
  if (!mark) return null
  const { count = 0, isNew = false, isUnsent = false, words } = mark
  return (
    <span className="frame-mark" data-tab-count={count || undefined} data-tab-new={isNew ? '' : undefined} data-tab-unsent={isUnsent ? '' : undefined}>
      {count > 0 && <span className="frame-mark-count" aria-hidden="true">{count > COUNT_MAX ? `${COUNT_MAX}+` : count}</span>}
      {isUnsent ? <PencilLine aria-hidden="true" /> : isNew && count === 0 && <span className="frame-mark-new" aria-hidden="true" />}
      <span className="sr-only">. {words}</span>
    </span>
  )
}
