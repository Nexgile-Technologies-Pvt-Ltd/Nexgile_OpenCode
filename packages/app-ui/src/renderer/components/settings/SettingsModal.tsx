/**
 * SettingsModal — Settings over the current view (desktop).
 *
 * Header: "Settings" · close. Left: a search box (filters pages by name, description and the settings on them), pinned
 * while the settings pages scroll under it; right: the selected page, scrolling on its own. The box
 * is filled like the rows' hover, not outlined, and its icon and text line up with theirs; typing
 * gives it the dialog's surface and a thin border in the focus colour, and ✕ clears it. Switching pages stays inside the
 * modal; the view underneath is untouched. Compact layouts keep the full-page settings route.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { getSettingsPageComponent } from '@/pages/settings/settings-pages'
import { useSettingsMenuItems } from '@/host/settings-pages'
import { useHostCapabilities } from '@/host'
import { SettingsPageScope } from './OwnerOnlySettings'
import { shownSettingsPage, UnavailableSettingsPageNotice } from './UnavailableSettingsPage'
import { SETTINGS_ICONS } from '@/components/icons/SettingsIcons'
import { useComputerUse } from '@/hooks/useComputerUse'
import { searchSettingsPages } from './settings-search'
import { getSettingsNavigatorPage, type SettingsSubpage } from '../../../shared/settings-registry'

interface SettingsModalProps {
  /** The page showing; null = closed */
  page: SettingsSubpage | null
  onPageChange: (page: SettingsSubpage) => void
  onClose: () => void
}

export function SettingsModal({ page, onPageChange, onClose }: SettingsModalProps) {
  const { t } = useTranslation()
  return (
    <Dialog open={page !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(880px,calc(100vh-5rem))] w-[min(1100px,calc(100vw-5rem))] max-w-none flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-none"
      >
        {/* Header */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-subtle pl-5 pr-3">
          <DialogTitle className="text-[1rem] font-medium text-foreground">{t('sidebar.settings')}</DialogTitle>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="flex size-8 items-center justify-center rounded-lg text-secondary transition-[background-color,color] duration-micro hover:bg-fill-hover hover:text-foreground"
          >
            <X className="size-[18px]" />
          </button>
        </div>
        <DialogDescription className="sr-only">{t('settingsModal.description')}</DialogDescription>
        {page && <SettingsModalBody page={page} onPageChange={onPageChange} />}
      </DialogContent>
    </Dialog>
  )
}

function SettingsModalBody({ page, onPageChange }: { page: SettingsSubpage; onPageChange: (page: SettingsSubpage) => void }) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = React.useState('')
  const searchRef = React.useRef<HTMLInputElement>(null)
  // Choosing the page that is open starts it again, as from a view inside it (Skills from its Marketplace)
  const [visit, setVisit] = React.useState(0)
  // A page this host hides opens Settings > App instead (WEB-02)
  const { isMethodAvailable, isSettingsPageAvailable } = useHostCapabilities()
  const shown = shownSettingsPage(page, isSettingsPageAvailable)
  const PageComponent = getSettingsPageComponent(shown)
  const settingsItems = useSettingsMenuItems()
  const computerUse = useComputerUse()

  const items = React.useMemo(
    () => searchSettingsPages(settingsItems, query, t, i18n.getResourceBundle(i18n.resolvedLanguage ?? 'en', 'translation') ?? {}, name => (
      name === 'getComputerUseSettings' ? computerUse === 'computer' : name === 'screen.state' ? computerUse === 'workspace' : isMethodAvailable(name)
    )),
    [query, t, i18n, settingsItems, isMethodAvailable, computerUse],
  )
  const selected = getSettingsNavigatorPage(page)
  // The list is longer than its column: a page opened by a link, a menu or a command can be below its end
  const selectedRef = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { selectedRef.current?.scrollIntoView({ block: 'nearest' }) }, [selected, query])

  return (
    <div className="flex min-h-0 flex-1">
      {/* Pages */}
      <nav aria-label={t('sidebar.settings')} className="flex w-64 shrink-0 flex-col border-r border-subtle">
        {/* Search: stays put while the pages scroll; icon and text in line with the rows' (their px-2.5
            is this 1px border + 9px, gap-3, an 18px icon column) */}
        <div className="shrink-0 px-3 pt-3 pb-2">
          <div
            className={cn(
              'group flex h-9 items-center gap-3 rounded-lg border border-[color:var(--border-control)] bg-fill-hover px-[9px]',
              'transition-[background-color] duration-micro hover:bg-fill-selected',
              // Focus: a line of two pixels on the border, as around the box of a message (COMPOSER_SURFACE)
              'focus-within:bg-floating focus-within:hover:bg-floating has-[input:focus-visible]:outline-2 has-[input:focus-visible]:-outline-offset-1 has-[input:focus-visible]:outline-focus',
            )}
          >
            <Search className="mx-px size-4 shrink-0 text-tertiary transition-colors duration-micro group-focus-within:text-secondary" aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('settingsModal.searchPlaceholder')}
              aria-label={t('settingsModal.searchPlaceholder')}
              className="h-full min-w-0 flex-1 bg-transparent text-[0.9375rem] text-foreground outline-none placeholder:text-tertiary"
            />
            {query && (
              <button
                type="button"
                onClick={() => { setQuery(''); searchRef.current?.focus() }}
                aria-label={t('common.clear')}
                className="-mr-1 flex size-6 shrink-0 items-center justify-center rounded-md text-tertiary transition-[background-color,color] duration-micro hover:bg-fill-pressed hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-3">
          {items.length === 0 ? (
            <p className="px-2.5 py-2 text-label text-tertiary">{t('settingsModal.noMatches')}</p>
          ) : items.map(({ page: item, setting }) => {
            const Icon = SETTINGS_ICONS[item.id]
            const active = item.id === selected
            return (
              <button
                key={item.id}
                ref={active ? selectedRef : undefined}
                type="button"
                // The open page starts again; a section's row shown for its child page (MCP Servers
                // for the MCP Marketplace) goes to the section's own page
                onClick={() => (item.id === page ? setVisit(n => n + 1) : onPageChange(item.id))}
                aria-current={active ? 'page' : undefined}
                title={t(item.descriptionKey)}
                className={cn(
                  'flex min-h-[2.375rem] w-full shrink-0 items-center gap-3 rounded-lg px-2.5 text-left text-[0.9375rem] text-foreground',
                  'transition-[background-color] duration-micro hover:bg-fill-hover',
                  active && 'bg-fill-selected hover:bg-fill-selected',
                )}
              >
                <Icon className="size-[18px] shrink-0 text-secondary" />
                <span className="min-w-0">
                  <span className="block truncate">{t(item.labelKey)}</span>
                  {/* The setting on that page that has what was typed */}
                  {setting && <span className="block truncate pb-1 text-label text-tertiary">{setting}</span>}
                </span>
              </button>
            )
          })}
        </div>
      </nav>

      {/* The page (its own header row and scrolling column) */}
      <div data-settings-modal="" className="@container/panel relative min-w-0 flex-1">
        <SettingsPageScope page={shown}>
          <PageComponent key={`${page}:${visit}`} />
        </SettingsPageScope>
        {shown !== page && <UnavailableSettingsPageNotice requested={page} onShowApp={() => onPageChange('app')} />}
      </div>
    </div>
  )
}
