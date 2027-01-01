/**
 * EAS-5: the tabs of the search with how many each kind has, and beside them the project and the time that are searched. Arrow keys, Home and
 * End move between the tabs; where they have no room, they scroll and nothing else does.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { SearchTab } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { TAB_KEYS, type PageTab } from './model'

export interface TabsProps {
  /** Those that this person has, in their order. */
  tabs: readonly PageTab[]
  open: PageTab
  /** null while nothing was counted; of a kind that is missing or never counted there is none. */
  counts: ReadonlyMap<PageTab, number> | null
  missing: readonly SearchTab[]
  /** The first numbers are on their way: each tab keeps the room of one, so that none moves away from under the pointer when they come. */
  isCounting: boolean
  id: string
  /** `byKey`: moved to with an arrow key, which is no step to go back to. */
  onOpen(tab: PageTab, byKey: boolean): void
}

export function Tabs({ tabs, open, counts, missing, isCounting, id, onOpen }: TabsProps) {
  const { t } = useTranslation()
  const buttons = useRef(new Map<PageTab, HTMLButtonElement>())
  useEffect(() => {
    void buttons.current.get(open)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [open])
  function onKey(event: KeyboardEvent) {
    const at = tabs.indexOf(open)
    const next = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    onOpen(tabs[next]!, true)
    buttons.current.get(tabs[next]!)?.focus()
  }
  return (
    // without a place of its own in the row of Tab: Firefox would stop at the box, because it scrolls, and only then at its tab
    <div role="tablist" tabIndex={-1} aria-label={t('specs.search.tabs.label')} className="relative -mx-1 flex min-w-0 max-w-full gap-1 overflow-x-auto p-1 outline-none [scrollbar-width:none]" data-search-tabs="">
      {tabs.map((tab) => {
        const count = tab !== 'all' && missing.includes(tab as SearchTab) ? undefined : counts?.get(tab)
        return (
          <button
            key={tab}
            ref={(element) => {
              if (element) buttons.current.set(tab, element)
              else buttons.current.delete(tab)
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${tab}`}
            aria-selected={tab === open}
            aria-controls={`${id}-panel`}
            tabIndex={tab === open ? 0 : -1}
            onClick={() => onOpen(tab, false)}
            onKeyDown={onKey}
            className={`flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${tab === open ? 'bg-sunken text-foreground' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`}
            data-search-tab={tab}
          >
            {t(TAB_KEYS[tab])}
            {count !== undefined && (
              <span className="rounded-full bg-foreground/[0.06] px-1.5 text-caption font-medium tabular-nums text-foreground" data-search-tab-count={count}>
                <span aria-hidden="true">{formatNumber(count)}</span>
                <span className="sr-only"> {t('specs.search.page.results', { count })}</span>
              </span>
            )}
            {isCounting && count === undefined && tab !== 'code' && (
              <span className="invisible rounded-full px-1.5 text-caption font-medium tabular-nums" aria-hidden="true" data-search-tab-room="">{formatNumber(0)}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
