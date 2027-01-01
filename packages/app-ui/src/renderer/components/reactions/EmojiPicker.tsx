/**
 * The emoji picker a React button opens: a search box, the person's recent picks, every emoji by
 * Unicode group, and a skin tone choice. Arrow keys move between emoji, Enter picks.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import * as storage from '@/lib/local-storage'
import {
  loadEmojiCatalog,
  moveInEmojiGrid,
  rememberEmoji,
  searchEmoji,
  withSkinTone,
  type GridKey,
  type PickerEmoji,
  type PickerGroup,
} from './emoji-catalog'

/** Emoji per row in the grid. */
const COLUMNS = 8

/** The person's recent picks on this device (most recent first). */
export function readRecentEmoji(): string[] {
  const value = storage.get<unknown>(storage.KEYS.recentEmoji, [])
  return Array.isArray(value) ? value.filter((e): e is string => typeof e === 'string') : []
}

/** Note a pick, for the recent row and the quick reactions. */
export function noteEmojiPicked(emoji: string): void {
  storage.set(storage.KEYS.recentEmoji, rememberEmoji(readRecentEmoji(), emoji))
}

function readSkinTone(): number {
  const value = storage.get<unknown>(storage.KEYS.emojiSkinTone, 0)
  return typeof value === 'number' && value >= 0 && value <= 5 ? value : 0
}

/** The hand used to show each skin tone on its button. */
const TONE_SWATCHES = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿']

interface Section {
  key: string
  title: string
  items: { emoji: string; label: string }[]
}

export interface EmojiPickerProps {
  /** The person picked `emoji` (whoever adds it notes it as recent, once it is added) */
  onPick: (emoji: string) => void
  className?: string
}

export function EmojiPicker({ onPick, className }: EmojiPickerProps) {
  const { t } = useTranslation()
  const [groups, setGroups] = React.useState<PickerGroup[] | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [query, setQuery] = React.useState('')
  const [tone, setTone] = React.useState(readSkinTone)
  const [toneOpen, setToneOpen] = React.useState(false)
  const [active, setActive] = React.useState(0)
  const gridRef = React.useRef<HTMLDivElement>(null)
  const searchRef = React.useRef<HTMLInputElement>(null)
  const recent = React.useMemo(readRecentEmoji, [])

  React.useEffect(() => {
    let alive = true
    loadEmojiCatalog()
      .then(loaded => { if (alive) setGroups(loaded) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [])

  const sections = React.useMemo<Section[]>(() => {
    if (!groups) return []
    const item = (e: PickerEmoji) => ({ emoji: withSkinTone(e, tone), label: e.label })
    if (query.trim()) {
      return [{ key: 'search', title: t('reactions.searchResults'), items: searchEmoji(groups, query).map(item) }]
    }
    const labels = new Map(groups.flatMap(g => g.emojis.flatMap(e => [[e.emoji, e.label] as const, ...(e.skins ?? []).map(s => [s, e.label] as const)])))
    const out: Section[] = []
    if (recent.length > 0) {
      out.push({ key: 'recent', title: t('reactions.recent'), items: recent.map(emoji => ({ emoji, label: labels.get(emoji) ?? emoji })) })
    }
    for (const group of groups) {
      out.push({ key: group.key, title: t(`reactions.groups.${group.key}`), items: group.emojis.map(item) })
    }
    return out
  }, [groups, query, tone, recent, t])

  const flat = React.useMemo(() => sections.flatMap(s => s.items), [sections])

  // A new search starts at its best match
  React.useEffect(() => { setActive(0) }, [query])

  const pick = onPick

  // Enter came before the emoji were loaded (they load with the first picker): its word's best match is picked then,
  // unless the person has typed on since
  const enteredEarly = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!groups || enteredEarly.current === null) return
    const word = enteredEarly.current
    enteredEarly.current = null
    if (word === query && flat[0]) pick(flat[0].emoji)
  }, [groups, flat, query, pick])

  const focusEmoji = (index: number) => {
    const next = Math.max(0, Math.min(flat.length - 1, index))
    setActive(next)
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-emoji-index="${next}"]`)?.focus()
  }

  const sectionSizes = React.useMemo(() => sections.map(s => s.items.length), [sections])

  const onGridKeyDown = (event: React.KeyboardEvent) => {
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    // Each section starts a new row: Up and Down keep the column across a section's end
    const next = moveInEmojiGrid(sectionSizes, active, event.key as GridKey, COLUMNS)
    if (next === 'search') searchRef.current?.focus()
    else focusEmoji(next)
  }

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    // Enter picks the best match of a search; with nothing typed there is none to pick
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!query.trim()) return
      if (flat[0]) pick(flat[0].emoji)
      else if (!groups) enteredEarly.current = query
    } else if (event.key === 'ArrowDown' && flat.length > 0) {
      event.preventDefault()
      focusEmoji(0)
    }
  }

  const chooseTone = (value: number) => {
    setTone(value)
    setToneOpen(false)
    storage.set(storage.KEYS.emojiSkinTone, value)
    searchRef.current?.focus()
  }

  const scrollToSection = (key: string) => {
    const header = gridRef.current?.querySelector<HTMLElement>(`[data-emoji-section="${key}"]`)
    if (header && gridRef.current) gridRef.current.scrollTop = header.offsetTop - gridRef.current.offsetTop
  }

  let index = 0
  return (
    <div className={cn('flex min-h-0 w-[316px] flex-col', className)} data-testid="emoji-picker">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-subtle p-2">
        <label className="flex h-control flex-1 items-center gap-1.5 rounded-md border border-[color:var(--border-control)] bg-fill-hover px-2 text-secondary focus-within:ring-2 focus-within:ring-accent">
          <Search aria-hidden className="size-3.5 shrink-0" />
          <input
            ref={searchRef}
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            enterKeyHint="search"
            onKeyDown={onSearchKeyDown}
            placeholder={t('reactions.searchPlaceholder')}
            aria-label={t('reactions.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-label text-foreground outline-none placeholder:text-tertiary"
            data-testid="emoji-search"
          />
        </label>
        <div className="relative">
          <button
            type="button"
            aria-label={`${t('reactions.skinTone')}: ${t(`reactions.skinTone.${tone}`)}`}
            title={t('reactions.skinTone')}
            aria-expanded={toneOpen}
            onClick={() => setToneOpen(open => !open)}
            className="motion-press grid size-control place-items-center rounded-md text-[1.125rem] leading-none hover:bg-fill-hover aria-expanded:bg-fill-hover"
            data-testid="emoji-skin-tone"
          >
            {TONE_SWATCHES[tone]}
          </button>
          {toneOpen && (
            <div role="radiogroup" aria-label={t('reactions.skinTone')} className="popover-styled absolute right-0 top-full z-10 mt-1 flex gap-0.5 p-1">
              {TONE_SWATCHES.map((swatch, value) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={tone === value}
                  aria-label={t(`reactions.skinTone.${value}`)}
                  title={t(`reactions.skinTone.${value}`)}
                  onClick={() => chooseTone(value)}
                  className="motion-press grid size-control place-items-center rounded-md text-[1.125rem] leading-none hover:bg-fill-hover aria-checked:bg-fill-selected"
                >
                  {swatch}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div
        ref={gridRef}
        role="grid"
        aria-label={t('reactions.add')}
        onKeyDown={onGridKeyDown}
        className="relative h-[264px] min-h-0 overflow-y-auto px-2 pb-2"
      >
        {failed ? (
          <p className="px-1 py-6 text-center text-label text-secondary">{t('reactions.loadFailed')}</p>
        ) : !groups ? (
          <div aria-hidden className="grid grid-cols-8 gap-0.5 pt-2">
            {Array.from({ length: 40 }, (_, i) => <div key={i} className="size-8 rounded-md bg-fill-hover/40" />)}
          </div>
        ) : flat.length === 0 ? (
          <p className="px-1 py-6 text-center text-label text-secondary" role="status">{t('reactions.noResults')}</p>
        ) : sections.map(section => (
          <div key={section.key} role="rowgroup">
            <div data-emoji-section={section.key} className="sticky top-0 z-[1] bg-[var(--surface-floating)] px-1 pb-1 pt-2 text-caption font-medium text-tertiary">
              {section.title}
            </div>
            <div role="row" className="grid grid-cols-8 gap-0.5">
              {section.items.map(item => {
                const at = index++
                return (
                  <button
                    key={`${section.key}:${item.emoji}`}
                    type="button"
                    role="gridcell"
                    data-emoji-index={at}
                    data-emoji={item.emoji}
                    tabIndex={at === active ? 0 : -1}
                    aria-label={item.label}
                    title={item.label}
                    onFocus={() => setActive(at)}
                    onClick={() => pick(item.emoji)}
                    className="motion-press grid size-8 place-items-center rounded-md text-[1.375rem] leading-none hover:bg-fill-hover focus-visible:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {item.emoji}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      {groups && !query.trim() && (
        <div className="flex shrink-0 items-center justify-between border-t border-subtle px-1.5 py-1">
          {sections.map(section => (
            <button
              key={section.key}
              type="button"
              tabIndex={-1}
              aria-label={section.title}
              title={section.title}
              onClick={() => scrollToSection(section.key)}
              className="motion-press grid size-7 place-items-center rounded-md text-[0.9375rem] leading-none opacity-70 hover:bg-fill-hover hover:opacity-100"
            >
              {section.items[0]?.emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
