/**
 * What stands behind the three dots of a document (PGE-2). Nothing but the bar stands above the text, so whatever a person
 * can do with a document is an entry of this menu, in the order of `DOCUMENT_MENU_GROUPS`.
 *
 * An entry comes from one of two places:
 *
 * - an action of a feature, registered with `registerSpecDocumentAction` (`registries.ts`), whose `place` is the menu,
 *   or which adds something to the text;
 * - a component of the page that has a window of its own (rename, export to a repository, approve): it stays where it is,
 *   with its window, and gives its entries with `useInDocumentMenu(…)` instead of drawing buttons.
 *
 * The bar waits for what a press answers (`DocumentPageBar.tsx`): meanwhile a second press does nothing. A string is said
 * under the bar ("Link copied"), and so is a failure: throw a `SaidProblem` to choose its words.
 */
import { createContext, useContext } from 'react'
import type { PageBarAction, PageBarChip, PageBarEntry, PageBarGroup, PageBarState } from '../components/PageBar'
import type { SpecsProblem } from '../specs-errors'
import { PageList, useGiven, usePageList, type Maybe } from './page-list'
import { DOCUMENT_MENU_GROUPS, type DocumentMenuGroup } from './registries'

export type DocumentMenuEntry = PageBarEntry & {
  group: DocumentMenuGroup
  /** Lower first in its group; the actions of the features have 100. */
  order?: number
}

const FEATURE_ORDER = 100

export class SaidProblem extends Error {
  constructor(readonly problem: SpecsProblem) {
    super(problem.key)
  }
}

/** What the bar says and has of one kind of document in place of what it has of all of them (PGE-7): a one-page summary is a draft until somebody says that it is right. */
export interface OwnBar {
  id: string
  state: PageBarState
  fact: string
  /** The first ones in the bar. What stands there on every document has the room that is left, and is in the menu otherwise. */
  buttons: ReadonlyArray<Exclude<PageBarAction, { href: string }>>
  /** Which of those that stand on every document comes first of all (its id), because the page is made for it (QAL-1): Share of a one-page summary. */
  ahead?: string
  /** The button of its own that makes room for `ahead` (its id): it is in the menu then, while the others take both places. */
  yields?: string
}

export class DocumentMenu extends PageList<DocumentMenuEntry> {
  /** Says something under the bar, for a window that was opened from the menu and is done (`DocumentPageBar` puts it here). */
  say: (words: string) => void = () => {}
  /** Runs an entry that another place of the page offers too (**Share**), as if it was chosen in the menu: once at a time, and the bar says what it answered. */
  run: (id: string, name: string, act: () => unknown) => unknown = () => {}
  readonly ownBar = new PageList<OwnBar>()
  readonly chips = new PageList<PageBarChip>()
}

/** The menu of the page around; null where a document stands without its frame (shared on its own, a note). */
export const DocumentMenuContext = createContext<DocumentMenu | null>(null)

/** The entries that the components of the page gave; a press runs what the component drew last. */
export function useDocumentMenuEntries(): DocumentMenuEntry[] {
  const menu = useContext(DocumentMenuContext)
  return usePageList(menu).map((entry) => (entry.href !== undefined ? entry : { ...entry, onSelect: (from) => menu?.now(entry.id)?.onSelect?.(from) }))
}

/**
 * Puts the entries into the menu of the document for as long as the component is there. Answers whether there is such a
 * menu: without the frame the component draws its buttons itself.
 */
export function useInDocumentMenu(owner: string, entries: ReadonlyArray<Maybe<DocumentMenuEntry>>): boolean {
  const menu = useContext(DocumentMenuContext)
  useGiven(menu, owner, entries)
  return menu !== null
}

/** The same for a page that draws the `DocumentFrame`, and so the menu, itself. */
export function InDocumentMenu({ owner, entries }: { owner: string; entries: ReadonlyArray<Maybe<DocumentMenuEntry>> }): null {
  useInDocumentMenu(owner, entries)
  return null
}

/** Gives the bar of the page what is this document's own, for as long as the component is there. */
export function useOwnBar(owner: string, bar: Maybe<OwnBar>): void {
  useGiven(useContext(DocumentMenuContext)?.ownBar ?? null, owner, [bar])
}

/** What a component of the page gave the bar; a press runs what the component drew last. */
export function useOwnBarOfPage(): OwnBar | null {
  const list = useContext(DocumentMenuContext)?.ownBar ?? null
  const [own] = usePageList(list)
  return own ? { ...own, buttons: own.buttons.map((button) => ({ ...button, onSelect: (from) => list?.now(own.id)?.buttons.find(({ id }) => id === button.id)?.onSelect(from) })) } : null
}

/** Says in the bar what happened on this page, for as long as there is something to answer (SOU-3). The bar has room for one. */
export function useBarChip(owner: string, chip: Maybe<PageBarChip>): void {
  useGiven(useContext(DocumentMenuContext)?.chips ?? null, owner, [chip])
}
export function useBarChipOfPage(): PageBarChip | null {
  const list = useContext(DocumentMenuContext)?.chips ?? null
  const [chip] = usePageList(list)
  return chip ? { ...chip, onSelect: (from) => list?.now(chip.id)?.onSelect(from) } : null
}

/** Whether the page has such a menu: a component whose buttons are all in it may have nothing left to draw. */
export const useHasDocumentMenu = (): boolean => useContext(DocumentMenuContext) !== null

/** The entries in the groups of the menu, each with its other words (`also-called.ts`). A group without an entry is not there. */
export function menuGroups(entries: readonly DocumentMenuEntry[], labelOf: (group: DocumentMenuGroup) => string, alsoOf: (id: string) => string | undefined = () => undefined): PageBarGroup[] {
  const orderOf = (entry: DocumentMenuEntry) => entry.order ?? FEATURE_ORDER
  return DOCUMENT_MENU_GROUPS.map((id) => ({ id, label: labelOf(id), entries: entries.filter((entry) => entry.group === id).sort((a, b) => orderOf(a) - orderOf(b)).map((entry) => ({ ...entry, also: entry.also ?? alsoOf(entry.id) })) })).filter((group) => group.entries.length > 0)
}
