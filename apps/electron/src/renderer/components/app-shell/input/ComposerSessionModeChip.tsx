import { matchesSearchQuery } from '@nexgile/shared/search'
/**
 * Mode picker chip in the composer toolbar (MSH-01, layout MSH-04): the role the session works in
 * (Code, Chat, Plan, …). Separate from the permission chip: the mode decides the role prompt and
 * which tools the model is offered, the permission level decides what needs approval. Choosing a
 * mode updates the session's `modeSlug`; tool calls follow it at once, the role prompt from the
 * next message, and the session moves to the profile the mode last ran on (MSH-04).
 *
 * Layout follows the Coding Agent's `ModeSelector`: a search box (more than six modes) or the hint
 * with the next / previous mode shortcuts, each row with name and description, and a bottom bar
 * with Mode Settings and the "Modes" title. Hidden modes are never listed. Next Mode and Previous
 * Mode (chat.nextMode / chat.previousMode) step through the listed modes from the keyboard.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Settings2, Shapes, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'
import { navigate, routes } from '@/lib/navigate'
import { SETTINGS_PAGES, type SettingsSubpage } from '../../../../shared/settings-registry'
import { DEFAULT_MODE_SLUG, listedModes, matchModesForSlash, normalizeSessionModeSlug, getAllModes, type ModeConfig } from '@nexgile/shared/modes'
import { useOptionalActionRegistry } from '@/actions/registry'
import { COMPOSER_CHIP } from './composer-styles'
import { useModeText } from './mode-text'
import { useActionHotkeyKeys } from './action-hotkey'

/** More modes than this and the picker offers a search box (Coding Agent `SEARCH_THRESHOLD`). */
const SEARCH_THRESHOLD = 6

/** Settings → Modes (MSH-05). The gear shows once that page is registered. */
const MODES_SETTINGS_PAGE = SETTINGS_PAGES.find(page => (page.id as string) === 'modes')?.id as SettingsSubpage | undefined

export interface ComposerSessionModeChipProps {
  /** The session's mode slug (undefined = Code) */
  modeSlug?: string
  onModeChange: (modeSlug: string) => void
  /** Custom modes listed after the built-in ones */
  customModes?: ModeConfig[]
  compact?: boolean
  disabled?: boolean
  /** Mode files that could not be read and modes loaded with a warning (MSH-06), shown under the list */
  issues?: string[]
  /** Next Mode / Previous Mode act on this composer (its panel has focus); default true */
  shortcutsActive?: boolean
}

/** The listed mode `step` places from `current` (wrapping), or the first one when `current` is not listed. */
export function adjacentModeSlug(modes: readonly ModeConfig[], current: string, step: 1 | -1): string | undefined {
  if (modes.length === 0) return undefined
  const index = modes.findIndex(mode => mode.slug === current)
  if (index === -1) return modes[0]!.slug
  return modes[(index + step + modes.length) % modes.length]!.slug
}

/**
 * The modes matching `query`: name or slug matches first, best first, then the modes whose
 * description matches (Coding Agent `ModeSelector`).
 */
export function filterPickerModes(modes: readonly ModeConfig[], query: string, describe: (mode: ModeConfig) => string): ModeConfig[] {
  const q = query.trim().toLowerCase()
  if (!q) return [...modes]
  const byName = matchModesForSlash(modes, q)
  const seen = new Set(byName.map(mode => mode.slug))
  const byDescription = modes.filter(mode => !seen.has(mode.slug) && matchesSearchQuery(q, describe(mode)))
  return [...byName, ...byDescription]
}

export function ComposerSessionModeChip({
  modeSlug,
  onModeChange,
  customModes,
  compact = false,
  disabled,
  issues = [],
  shortcutsActive = true,
}: ComposerSessionModeChipProps) {
  const { t } = useTranslation()
  const modeText = useModeText()
  const [open, setOpen] = React.useState(false)
  const [search, setSearch] = React.useState('')
  const searchRef = React.useRef<HTMLInputElement>(null)
  const selectedRef = React.useRef<HTMLButtonElement>(null)
  // Optimistic local state - updates immediately, syncs with prop (confirmation from backend)
  const [optimistic, setOptimistic] = React.useState(normalizeSessionModeSlug(modeSlug))
  React.useEffect(() => {
    setOptimistic(normalizeSessionModeSlug(modeSlug))
  }, [modeSlug])

  const all = React.useMemo(() => getAllModes(customModes), [customModes])
  const modes = React.useMemo(() => listedModes(all), [all])
  const current = all.find(mode => mode.slug === optimistic)
  const currentName = current ? modeText.name(current) : optimistic
  const showSearch = modes.length > SEARCH_THRESHOLD
  const filtered = React.useMemo(
    () => filterPickerModes(modes, search, modeText.description),
    // modeText is rebuilt each render; its output only changes with the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modes, search, t],
  )

  const select = (slug: string) => {
    if (slug !== optimistic) {
      setOptimistic(slug)
      onModeChange(slug)
    }
    setOpen(false)
    setSearch('')
  }

  // Next Mode / Previous Mode, like the Coding Agent's ⌘. and ⌘⇧.
  const registry = useOptionalActionRegistry()
  const stepRef = React.useRef<(step: 1 | -1) => void>(() => {})
  stepRef.current = (step) => {
    const slug = adjacentModeSlug(modes, optimistic, step)
    if (slug && slug !== optimistic) {
      setOptimistic(slug)
      onModeChange(slug)
    }
  }
  const activeRef = React.useRef(false)
  activeRef.current = shortcutsActive && !disabled
  const register = registry?.register
  React.useEffect(() => {
    if (!register) return
    const enabled = () => activeRef.current
    const offNext = register({ actionId: 'chat.nextMode', handler: () => stepRef.current(1), enabled })
    const offPrevious = register({ actionId: 'chat.previousMode', handler: () => stepRef.current(-1), enabled })
    return () => { offNext(); offPrevious() }
  }, [register])
  const nextKeys = useActionHotkeyKeys('chat.nextMode')
  const previousKeys = useActionHotkeyKeys('chat.previousMode')
  const shortcutText = nextKeys.length > 0 && previousKeys.length > 0
    ? t('modes.picker.shortcuts', { next: nextKeys.join(' + '), previous: previousKeys.join(' + ') })
    : ''
  const hint = [t('modes.picker.hint'), shortcutText].filter(Boolean).join(' ')

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (!next) setSearch('')
  }

  // Focus the search box and bring the current mode into view when the picker opens
  React.useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      searchRef.current?.focus()
      selectedRef.current?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && filtered[0]) {
      event.preventDefault()
      select(filtered[0].slug)
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          // Named with the mode it shows ("Mode: Code"), so its visible text is part of its name
          aria-label={`${t('modes.picker.label')}: ${currentName}`}
          aria-haspopup="dialog"
          data-mode={optimistic}
          disabled={disabled}
          title={`${t('modes.picker.label')}: ${currentName}`}
          className={cn(
            COMPOSER_CHIP,
            'shrink-0',
            optimistic !== DEFAULT_MODE_SLUG && 'bg-accent-tint text-accent hover:bg-accent-tint hover:text-accent data-[state=open]:bg-accent-tint data-[state=open]:text-accent [&_svg]:text-accent',
          )}
        >
          <Shapes className="size-4 shrink-0" aria-hidden />
          {!compact && <span className="@max-[32rem]/panel:hidden" data-mode-name>{currentName}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" sideOffset={6} className="w-80 overflow-hidden p-0" data-mode-picker>
        <div className="flex flex-col">
          {showSearch ? (
            <div className="relative border-b border-border/50 p-2">
              <input
                ref={searchRef}
                aria-label={t('modes.picker.searchLabel')}
                value={search}
                onChange={event => setSearch(event.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder={t('modes.picker.searchPlaceholder')}
                className="h-8 w-full rounded-md border border-border/60 bg-background px-2 pr-7 text-label outline-none focus-visible:ring-1 focus-visible:ring-ring"
                data-mode-search
              />
              {search && (
                <button
                  type="button"
                  aria-label={t('modes.picker.clearSearch')}
                  onClick={() => { setSearch(''); searchRef.current?.focus() }}
                  className="absolute inset-y-0 right-3.5 flex items-center text-tertiary hover:text-foreground"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
          ) : (
            <div className="border-b border-border/50 px-3 py-2 text-label-sm text-tertiary" data-mode-hint>{hint}</div>
          )}

          <div role="listbox" aria-label={t('modes.picker.label')} className="max-h-[min(20rem,50vh)] space-y-0.5 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-2 py-1.5 text-label text-tertiary" data-mode-no-results>{t('modes.picker.noResults')}</div>
            ) : filtered.map(mode => {
              const selected = mode.slug === optimistic
              const description = modeText.description(mode)
              return (
                <button
                  key={mode.slug}
                  ref={selected ? selectedRef : undefined}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-mode-option={mode.slug}
                  onClick={() => select(mode.slug)}
                  className={cn(
                    'motion-press flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-fill-hover',
                    selected && 'bg-fill-selected',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-label font-medium text-foreground">{modeText.name(mode)}</span>
                    {description && <span className="block truncate text-label-sm text-tertiary">{description}</span>}
                  </span>
                  {selected && <Check className="mt-0.5 size-4 shrink-0 text-secondary" aria-hidden />}
                </button>
              )
            })}
          </div>

          {issues.length > 0 && (
            <div className="space-y-0.5 border-t border-border/50 px-3 py-1.5 text-label-sm text-warning" data-mode-issues>
              {issues.slice(0, 3).map(issue => <p key={issue} className="[overflow-wrap:anywhere]" title={issue}>{issue}</p>)}
              {issues.length > 3 && <p className="text-tertiary">{t('modes.picker.moreIssues', { count: issues.length - 3 })}</p>}
            </div>
          )}

          <div className="flex items-center justify-between border-t border-border/50 px-2 py-1.5">
            <div className="flex items-center gap-1">
              {MODES_SETTINGS_PAGE && (
                <button
                  type="button"
                  aria-label={t('modes.picker.settings')}
                  title={t('modes.picker.settings')}
                  onClick={() => { setOpen(false); navigate(routes.view.settings(MODES_SETTINGS_PAGE)) }}
                  className="flex size-6 items-center justify-center rounded-md text-tertiary hover:bg-fill-hover hover:text-foreground"
                  data-mode-settings
                >
                  <Settings2 className="size-3.5" aria-hidden />
                </button>
              )}
            </div>
            <div className="pr-1 text-label-sm font-medium text-tertiary" title={showSearch ? hint : undefined} data-mode-footer-title>
              {t('modes.picker.title')}
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
