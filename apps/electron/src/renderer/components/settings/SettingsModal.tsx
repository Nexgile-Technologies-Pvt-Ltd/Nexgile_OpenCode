/**
 * SettingsModal — Settings over the current view (desktop).
 *
 * Header: "Settings" · close. Left: a search box (filters pages by name and description) and the
 * settings pages; right: the selected page, scrolling on its own. Switching pages stays inside the
 * modal; the view underneath is untouched. Compact layouts keep the full-page settings route.
 */

import { searchItems } from '@nexgile/shared/search'
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { getSettingsPageComponent } from '@/pages/settings/settings-pages'
import { SETTINGS_ITEMS } from '../../../shared/menu-schema'
import { SETTINGS_ICONS } from '@/components/icons/SettingsIcons'
import { getSettingsChildPages, getSettingsNavigatorPage, type SettingsSubpage } from '../../../shared/settings-registry'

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
          <DialogTitle className="text-[16px] font-medium text-foreground">{t('sidebar.settings')}</DialogTitle>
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
  const { t } = useTranslation()
  const [query, setQuery] = React.useState('')
  // Choosing the page that is open starts it again, as from a view inside it (Skills from its Marketplace)
  const [visit, setVisit] = React.useState(0)
  const PageComponent = getSettingsPageComponent(page)

  const items = React.useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return SETTINGS_ITEMS
    // A page shown inside another's section (MCP Marketplace) is found through its parent's row
    return searchItems(SETTINGS_ITEMS, q, item => [
      t(item.labelKey),
      t(item.descriptionKey),
      ...getSettingsChildPages(item.id).flatMap(child => [t(child.labelKey), t(child.descriptionKey)]),
    ])
  }, [query, t])
  const selected = getSettingsNavigatorPage(page)

  return (
    <div className="flex min-h-0 flex-1">
      {/* Pages */}
      <nav aria-label={t('sidebar.settings')} className="flex w-64 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-subtle px-3 py-3">
        <div className="mb-2 flex h-9 items-center gap-2 rounded-lg border border-border px-2.5 focus-within:ring-1 focus-within:ring-focus/55">
          <Search className="size-4 shrink-0 text-tertiary" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settingsModal.searchPlaceholder')}
            aria-label={t('settingsModal.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-foreground outline-none placeholder:text-tertiary"
          />
        </div>
        {items.length === 0 ? (
          <p className="px-2.5 py-2 text-label text-tertiary">{t('settingsModal.noMatches')}</p>
        ) : items.map(item => {
          const Icon = SETTINGS_ICONS[item.id]
          const active = item.id === selected
          return (
            <button
              key={item.id}
              type="button"
              // The open page starts again; a section's row shown for its child page (MCP Servers
              // for the MCP Marketplace) goes to the section's own page
              onClick={() => (item.id === page ? setVisit(n => n + 1) : onPageChange(item.id))}
              aria-current={active ? 'page' : undefined}
              title={t(item.descriptionKey)}
              className={cn(
                'flex h-[38px] w-full shrink-0 items-center gap-3 rounded-lg px-2.5 text-left text-[15px] text-foreground',
                'transition-[background-color] duration-micro hover:bg-fill-hover',
                active && 'bg-fill-selected hover:bg-fill-selected',
              )}
            >
              <Icon className="size-[18px] shrink-0 text-secondary" />
              <span className="min-w-0 truncate">{t(item.labelKey)}</span>
            </button>
          )
        })}
      </nav>

      {/* The page (its own header row and scrolling column) */}
      <div data-settings-modal="" className="@container/panel relative min-w-0 flex-1">
        <PageComponent key={`${page}:${visit}`} />
      </div>
    </div>
  )
}
