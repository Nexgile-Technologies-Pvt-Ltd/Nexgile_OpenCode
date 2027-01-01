/**
 * PGE-4: the head of a tree beside what is open: which tree it is, the search with its filter, and what can be added. The frame has its
 * place (`<InFrame part="tree">`); the search opens below it. The tree beside a document and that of the knowledge files (KNW-1) use it.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { ListFilter, Plus, type LucideIcon } from 'lucide-react'
import { WaitsBeside } from '../../shell/LoadingState'
import { useScrollableMenu } from '../../shell/menu-scroll'
import { ListSearch } from '../components/ListSearch'
import { menuRow } from '../components/SpecMenu'
import { SPECS_FILTER_SELECT } from '../components/specs-styles'
import { TREE_TITLE_ID } from '../editor/DocumentFrame'

export interface TreeAdd {
  id: string
  icon: LucideIcon
  label: string
  /** A line stands above it. */
  apart?: boolean
  run(): void
}

export interface TreeHeadProps {
  title: string
  filterId: string
  isFilterOpen: boolean
  /** Something is left out, so the button says so. */
  isFiltered: boolean
  onFilter(): void
  /** What the person can add; nothing: no button. */
  adds: readonly TreeAdd[]
  addLabel?: string
  /** How much a long tree has in all, as a number and in words. */
  count?: { number: string; words: string } | null
  /** What can be added is known with an answer that is on its way: the search keeps its place until then. */
  waits?: boolean
}

export function TreeHead({ title, count = null, filterId, isFilterOpen, isFiltered, onFilter, adds, addLabel, waits = false }: TreeHeadProps) {
  const { t } = useTranslation()
  const words = t(isFilterOpen ? 'specs.tree.filter.close' : 'specs.tree.filter.open')
  return (
    <>
      <h2 id={TREE_TITLE_ID} title={count?.words}>{title}</h2>
      {count !== null && (
        <span className="frame-tree-count" title={count.words} data-tree-count="">
          <span aria-hidden="true">{count.number}</span>
          <span className="sr-only">{count.words}</span>
        </span>
      )}
      {waits && <WaitsBeside />}
      <button type="button" className="frame-button" aria-label={words} title={words} aria-expanded={isFilterOpen} aria-controls={isFilterOpen ? filterId : undefined} onClick={onFilter} data-tree-filter-button="" data-on={isFiltered ? '' : undefined}>
        <ListFilter aria-hidden="true" />
      </button>
      {adds.length > 0 && <AddMenu adds={adds} label={addLabel ?? t('specs.tree.add')} />}
    </>
  )
}

function AddMenu({ adds, label }: { adds: readonly TreeAdd[]; label: string }) {
  const menu = useScrollableMenu()
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger ref={menu.trigger} className="frame-button" aria-label={label} title={label} data-tree-add-button="">
        <Plus aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content {...menu.content} align="end" sideOffset={4} collisionPadding={8} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1rem)] min-w-48 border border-border bg-background shadow-elev-2">
          {adds.map(({ id, icon: Icon, label, apart, run }, n) => [
            apart && n > 0 && <Menu.Separator key={`above ${id}`} className="my-1.5 h-px bg-border" />,
            <Menu.Item
              key={id}
              className={`${menuRow} pointer-coarse:min-h-11`}
              onSelect={() => {
                // the dialog that this opens gives the focus back to the button
                menu.trigger.current?.focus({ preventScroll: true })
                run()
              }}
              data-tree-add={id}
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              {label}
            </Menu.Item>,
          ])}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

export interface TreeFilterFieldsProps {
  id: string
  text: string
  only: string
  /** What the search looks in, and the longest text it takes. */
  label: string
  hint: string
  maxChars: number
  choicesLabel: string
  /** The first one leaves nothing out. One that cannot be told just now is `isOff`. */
  choices: readonly { id: string; words: string; isOff?: boolean }[]
  /** What was found, or what the search waits for. */
  said: string
  onText(text: string): void
  onOnly(id: string): void
  onClose(): void
  /** Enter in the search. */
  onEnter?(): void
  /** It is there without a press: it does not take the focus. */
  isStanding?: boolean
}

export function TreeFilterFields({ id, text, only, label, hint, maxChars, choicesLabel, choices, said, onText, onOnly, onClose, onEnter, isStanding = false }: TreeFilterFieldsProps) {
  const box = useRef<HTMLDivElement>(null)
  // it stands there already on the next page of a search: the focus is where the person works then
  const isFirst = useRef(!isStanding && text === '' && only === choices[0]?.id)
  useEffect(() => {
    if (isFirst.current) box.current?.querySelector('input')?.focus()
  }, [])
  return (
    <div
      ref={box}
      id={id}
      role="search"
      aria-label={label}
      className="tree-filter"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) onEnter?.()
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        if (text !== '') onText('')
        else onClose()
      }}
      data-tree-filter=""
    >
      <ListSearch aria-label={label} placeholder={hint} value={text} maxLength={maxChars} onChange={(event) => onText(event.target.value)} data-tree-search="" />
      <select aria-label={choicesLabel} value={only} onChange={(event) => onOnly(event.target.value)} className={`${SPECS_FILTER_SELECT} w-full`} data-tree-only="">
        {choices.map((choice) => <option key={choice.id} value={choice.id} disabled={choice.isOff}>{choice.words}</option>)}
      </select>
      <p role="status" className={said === '' ? 'sr-only' : 'px-1 text-label-sm text-foreground/70'} data-tree-found="">{said}</p>
    </div>
  )
}
