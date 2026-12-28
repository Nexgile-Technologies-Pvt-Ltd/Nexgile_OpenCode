/**
 * PGE-4: the head of the tree beside a document: which of the two trees it is, the search with its filter, and what can be added. The
 * frame has its place (`<InFrame part="tree">`); the search opens below it.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { FilePlus2, FolderPlus, ListFilter, Plus, type LucideIcon } from 'lucide-react'
import { SPEC_TREE_LIMITS } from '@nexgile/platform-client'
import { useScrollableMenu } from '../../shell/menu-scroll'
import { ListSearch } from '../components/ListSearch'
import { menuRow } from '../components/SpecMenu'
import { SPECS_FILTER_SELECT } from '../components/specs-styles'
import { TREE_TITLE_ID } from '../editor/DocumentFrame'
import { TREE_CHOICES, type TreeChoice, type TreeFilter } from './spec-tree'

export interface TreeHeadProps {
  title: string
  filterId: string
  isFilterOpen: boolean
  /** Something is left out, so the button says so. */
  isFiltered: boolean
  onFilter(): void
  onNewSpec: (() => void) | null
  onNewFolder: (() => void) | null
}

export function TreeHead({ title, filterId, isFilterOpen, isFiltered, onFilter, onNewSpec, onNewFolder }: TreeHeadProps) {
  const { t } = useTranslation()
  const words = t(isFilterOpen ? 'specs.tree.filter.close' : 'specs.tree.filter.open')
  return (
    <>
      <h2 id={TREE_TITLE_ID}>{title}</h2>
      <button type="button" className="frame-button" aria-label={words} title={words} aria-expanded={isFilterOpen} aria-controls={isFilterOpen ? filterId : undefined} onClick={onFilter} data-tree-filter-button="" data-on={isFiltered ? '' : undefined}>
        <ListFilter aria-hidden="true" />
      </button>
      {(onNewSpec || onNewFolder) && <AddMenu onNewSpec={onNewSpec} onNewFolder={onNewFolder} />}
    </>
  )
}

function AddMenu({ onNewSpec, onNewFolder }: Pick<TreeHeadProps, 'onNewSpec' | 'onNewFolder'>) {
  const { t } = useTranslation()
  const menu = useScrollableMenu()
  const entry = (id: string, Icon: LucideIcon, label: string, run: () => void) => (
    <Menu.Item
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
    </Menu.Item>
  )
  return (
    <Menu.Root {...menu.root}>
      <Menu.Trigger ref={menu.trigger} className="frame-button" aria-label={t('specs.tree.add')} title={t('specs.tree.add')} data-tree-add-button="">
        <Plus aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content {...menu.content} align="end" sideOffset={4} collisionPadding={8} data-specs-segments="spacious" className="z-dropdown w-max max-w-[calc(100vw-1rem)] min-w-48 border border-border bg-background shadow-elev-2">
          {onNewSpec && entry('spec', FilePlus2, t('specs.project.specs.newSpec'), onNewSpec)}
          {onNewFolder && entry('folder', FolderPlus, t('specs.contents.newFolder'), onNewFolder)}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

const CHOICE_KEYS: Record<TreeChoice, string> = { all: 'specs.tree.only.all', flags: 'specs.tree.only.flags', mine: 'specs.tree.only.mine', notAgreed: 'specs.tree.only.notAgreed' }

export function TreeFilterFields({ id, filter, isCounted, said, onChange, onClose }: {
  id: string
  filter: TreeFilter
  /** False: what is open is not known, so nothing can be filtered by it. */
  isCounted: boolean
  /** What was found, or what the search waits for. */
  said: string
  onChange(change: Partial<TreeFilter>): void
  onClose(): void
}) {
  const { t } = useTranslation()
  const box = useRef<HTMLDivElement>(null)
  // it stands there already on the next page of a search: the focus is where the person works then
  const isFirst = useRef(filter.text === '' && filter.only === 'all')
  useEffect(() => {
    if (isFirst.current) box.current?.querySelector('input')?.focus()
  }, [])
  return (
    <div
      ref={box}
      id={id}
      role="search"
      aria-label={t('specs.tree.search')}
      className="tree-filter"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        event.stopPropagation()
        if (filter.text !== '') onChange({ text: '' })
        else onClose()
      }}
      data-tree-filter=""
    >
      <ListSearch aria-label={t('specs.tree.search')} placeholder={t('specs.tree.searchHint')} value={filter.text} maxLength={SPEC_TREE_LIMITS.searchChars} onChange={(event) => onChange({ text: event.target.value })} data-tree-search="" />
      <select aria-label={t('specs.tree.only.label')} value={filter.only} onChange={(event) => onChange({ only: event.target.value as TreeChoice })} className={`${SPECS_FILTER_SELECT} w-full`} data-tree-only="">
        {TREE_CHOICES.map((choice) => <option key={choice} value={choice} disabled={!isCounted && (choice === 'flags' || choice === 'mine')}>{t(CHOICE_KEYS[choice])}</option>)}
      </select>
      <p role="status" className={said === '' ? 'sr-only' : 'px-1 text-label-sm text-foreground/70'} data-tree-found="">{said}</p>
    </div>
  )
}
