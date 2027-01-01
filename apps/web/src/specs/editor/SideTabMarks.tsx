/**
 * What a tab of the panel says while another one is open (PGE-3): how many things are open in it, that something is new there, or
 * that the person wrote something that is not sent. The component that knows gives it with `useSideTabMark`; the frame draws it on
 * the tab, and on the button at the folded edge. A tab that not every page has (`OfferedTab`) is there while a component says so (`useSideTabThere`).
 */
import { createContext, useContext } from 'react'
import { PencilLine } from 'lucide-react'
import { useGiven, usePageList, type PageList } from './page-list'
import type { OfferedTab, SideTab } from './side-panel-places'

export interface SideTabMark {
  /** Open things, as a number; none is drawn for 0. */
  count?: number
  /** `count` is as far as it was counted; there may be more. */
  isMore?: boolean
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

export type OfferedTabList = PageList<{ id: OfferedTab }>
export const OfferedTabsContext = createContext<OfferedTabList | null>(null)

/** The tab is there while `isThere`; when it goes, the tab of before is open again. `waits`: it is not known yet, so the others do not stand in its place meanwhile. */
export function useSideTabThere(tab: OfferedTab, isThere: boolean, waits = false): void {
  useGiven(useContext(OfferedTabsContext), tab, [isThere && { id: tab }], waits)
}

/** In the place of a document that is still to come: with it come its tabs. */
export const useSideTabsToCome = (): void => useGiven(useContext(OfferedTabsContext), 'to-come', [], true)

export function useSideTabMarks(list: SideTabMarkList): ReadonlyMap<SideTab, SideTabMark> {
  return new Map(usePageList(list).map((mark) => [mark.id, mark]))
}

/** From here on the exact number says no more than that there are many. */
const COUNT_MAX = 99
const drawnCount = ({ count = 0, isMore = false }: SideTabMark) => (count > COUNT_MAX ? `${COUNT_MAX}+` : isMore ? `${count}+` : String(count))
/** The words have the number that is drawn. They do not when it adds two kinds: 5 is "1 open comment. 4 open suggestions". */
const isCountInWords = (mark: SideTabMark) => (mark.count ?? 0) === 0 || mark.words.split(/\D+/).includes(drawnCount(mark))

/** The name of a button that shows only a picture and the mark. What can be read on it is in its name (WCAG 2.5.3). */
export function nameWithMark(name: string, mark: SideTabMark | undefined): string {
  if (!mark) return name
  return `${name}${isCountInWords(mark) ? '' : ` ${drawnCount(mark)}`}. ${mark.words}`
}

export function TabMark({ mark }: { mark: SideTabMark | undefined }) {
  if (!mark) return null
  const { count = 0, isNew = false, isUnsent = false, words } = mark
  return (
    <span className="frame-mark" data-tab-count={count || undefined} data-tab-new={isNew ? '' : undefined} data-tab-unsent={isUnsent ? '' : undefined}>
      {count > 0 && <span className="frame-mark-count" aria-hidden={isCountInWords(mark) || undefined}>{drawnCount(mark)}</span>}
      {isUnsent ? <PencilLine aria-hidden="true" /> : isNew && count === 0 && <span className="frame-mark-new" aria-hidden="true" />}
      <span className="sr-only">. {words}</span>
    </span>
  )
}
