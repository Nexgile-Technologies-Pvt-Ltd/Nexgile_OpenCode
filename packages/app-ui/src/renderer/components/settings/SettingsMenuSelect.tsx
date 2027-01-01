/**
 * SettingsMenuSelect
 *
 * Menu-style dropdown select with support for option descriptions.
 * Uses Radix Popover for collision detection and accessibility.
 * Includes search/filter when options exceed threshold.
 * Keyboard: it opens on the chosen option; the arrow keys, Home and End go to another one, Enter takes it.
 */

import { searchItems } from '@nexgile/shared/search'
import * as React from 'react'
import { useTranslation } from "react-i18next"
import { Check, ChevronDown, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { settingsUI } from './SettingsUIConstants'
import { useSettingOff } from './OwnerOnlySettings'

export interface SettingsMenuSelectOption {
  /** Value for this option */
  value: string
  /** Display label */
  label: string
  /** Optional description/subtitle */
  description?: string
}

export interface SettingsMenuSelectProps {
  /** Currently selected value */
  value: string
  /** Change handler */
  onValueChange: (value: string) => void
  /** Available options */
  options: SettingsMenuSelectOption[]
  /** Placeholder when nothing selected */
  placeholder?: string
  /** Disabled state */
  disabled?: boolean
  /** The channel that this row calls (`useSettingOff`); none is needed on a page that is wholly the workspace's */
  changes?: string
  /** Additional className for trigger */
  className?: string
  /** Width of the dropdown menu */
  menuWidth?: number
  /** Called when hovering over an option (for live preview). Pass null on leave. */
  onHover?: (value: string | null) => void
  /** Enable search filter (auto-enabled when options > 8) */
  searchable?: boolean
  /** Placeholder for search input */
  searchPlaceholder?: string
  /** What is chosen here, read before the value (alone, the trigger says only the value) */
  'aria-label'?: string
  /** The element that says what is chosen here (the row's label): read after the value */
  'aria-describedby'?: string
}

/** Where the focus goes from option `index` (-1: from the search field) with a key; null: the key is not one of the list's. */
export function nextOptionIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null
  if (key === 'ArrowDown') return Math.min(index + 1, count - 1)
  if (key === 'ArrowUp') return Math.max(index - 1, 0)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

/**
 * Chip trigger (mockup `.chip-btn`): pill with a hairline, secondary label, fill on hover/open.
 * 28px; 36px in a compact panel.
 */
const menuSelectTriggerClass = cn(
  'motion-press inline-flex h-control max-w-full items-center gap-1 rounded-full pl-2.5 pr-2 in-data-compact:h-9',
  'text-label font-medium text-secondary inset-ring inset-ring-border',
  'hover:bg-fill-hover hover:text-foreground data-[state=open]:bg-fill-hover data-[state=open]:text-foreground',
  'disabled:cursor-not-allowed disabled:text-disabled disabled:hover:bg-transparent'
)

/**
 * SettingsMenuSelect - Menu-style dropdown with descriptions
 *
 * Uses Radix Popover for automatic collision detection and positioning.
 * Trigger styled like the model selector in FreeFormInput.
 * Includes search filter when options exceed 8 or searchable prop is true.
 */
export function SettingsMenuSelect({
  value,
  onValueChange,
  options,
  placeholder = 'Select...',
  disabled: isOff,
  changes,
  className,
  menuWidth = 280,
  onHover,
  searchable,
  searchPlaceholder,
  'aria-label': ariaLabel,
  'aria-describedby': describedBy,
}: SettingsMenuSelectProps) {
  const disabled = useSettingOff(changes) || isOff
  const { t } = useTranslation()
  const effectiveSearchPlaceholder = searchPlaceholder ?? t("common.search")
  const [isOpen, setIsOpen] = React.useState(false)
  const [searchQuery, setSearchQuery] = React.useState('')
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)

  const selectedOption = options.find((o) => o.value === value)

  // Show search when explicitly enabled or when there are many options
  const showSearch = searchable ?? options.length > 8

  // Filter options based on search query
  const filteredOptions = React.useMemo(() => {
    if (!searchQuery.trim()) return options
    const query = searchQuery.toLowerCase()
    return searchItems(options, query, option => [option.label, option.value, option.description])
  }, [options, searchQuery])

  const handleSelect = (optionValue: string) => {
    onValueChange(optionValue)
    setIsOpen(false)
    setSearchQuery('')
    // Clear preview on selection since the actual value is now set
    onHover?.(null)
  }

  // Clear preview when popover closes (via click outside, escape, etc.)
  const handleOpenChange = (open: boolean) => {
    setIsOpen(open)
    if (!open) {
      onHover?.(null)
      setSearchQuery('')
    }
  }

  const optionButtons = () => Array.from(listRef.current?.querySelectorAll('button') ?? [])

  // Opens on the search field, or on the chosen option: Enter there keeps it
  const focusOnOpen = (event: Event) => {
    event.preventDefault()
    const target = showSearch ? searchInputRef.current : listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? optionButtons()[0]
    target?.focus()
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const inSearch = event.target === searchInputRef.current
    // Home and End move the caret there
    if (inSearch && event.key !== 'ArrowDown') return
    const buttons = optionButtons()
    const next = nextOptionIndex(event.key, buttons.indexOf(event.target as HTMLButtonElement), buttons.length)
    if (next === null) return
    event.preventDefault()
    buttons[next]?.focus()
  }

  return (
    <Popover open={isOpen} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-label={ariaLabel ? `${ariaLabel}: ${selectedOption?.label ?? placeholder}` : undefined}
          aria-describedby={describedBy}
          className={cn(menuSelectTriggerClass, className)}
        >
          <span className="truncate">{selectedOption?.label || placeholder}</span>
          <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={4}
        collisionPadding={8}
        // Above the settings dialog (z-modal), which otherwise covers the menu
        className="p-1 z-floating-menu"
        style={{ width: menuWidth }}
        onMouseLeave={() => onHover?.(null)}
        onOpenAutoFocus={focusOnOpen}
        onKeyDown={handleKeyDown}
      >
        {showSearch && (
          <div className="relative mb-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-tertiary" aria-hidden />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={effectiveSearchPlaceholder}
              aria-label={effectiveSearchPlaceholder}
              className="field-surface h-control-lg w-full rounded-md pl-8 pr-3 text-label"
            />
          </div>
        )}
        <div ref={listRef} className="max-h-64 space-y-px overflow-auto">
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-3 text-center text-label text-tertiary">
              {t('modes.picker.noResults')}
            </div>
          ) : (
            filteredOptions.map((option) => {
              const isSelected = value === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelect(option.value)}
                  onMouseEnter={() => onHover?.(option.value)}
                  onFocus={() => onHover?.(option.value)}
                  className={cn(
                    'flex min-h-row-menu w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left -outline-offset-2',
                    'transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant'
                  )}
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-label text-foreground">{option.label}</div>
                    {option.description && (
                      <div className={cn(settingsUI.descriptionSmall, settingsUI.labelDescriptionGap)}>
                        {option.description}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="size-4 shrink-0 text-accent" aria-hidden />
                  )}
                </button>
              )
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/**
 * SettingsMenuSelectRow - Inline row with label and menu select
 */
export interface SettingsMenuSelectRowProps {
  /** Row label */
  label: string
  /** Optional description below label */
  description?: string
  /** Currently selected value */
  value: string
  /** Change handler */
  onValueChange: (value: string) => void
  /** Available options */
  options: SettingsMenuSelectOption[]
  /** Placeholder text */
  placeholder?: string
  /** Disabled state */
  disabled?: boolean
  /** The channel that this row calls (`useSettingOff`); none is needed on a page that is wholly the workspace's */
  changes?: string
  /** Additional className */
  className?: string
  /** Whether inside a card */
  inCard?: boolean
  /** Width of the dropdown menu */
  menuWidth?: number
  /** Called when hovering over an option (for live preview). Pass null on leave. */
  onHover?: (value: string | null) => void
  /** Enable search filter (auto-enabled when options > 8) */
  searchable?: boolean
  /** Placeholder for search input */
  searchPlaceholder?: string
}

export function SettingsMenuSelectRow({
  label,
  description,
  value,
  onValueChange,
  options,
  placeholder = 'Select...',
  disabled: isOff,
  changes,
  className,
  inCard = true,
  menuWidth = 280,
  onHover,
  searchable,
  searchPlaceholder,
}: SettingsMenuSelectRowProps) {
  const disabled = useSettingOff(changes) || isOff
  const labelId = React.useId()
  return (
    <div
      data-layout="settings-row"
      className={cn(
        'flex items-center justify-between',
        inCard ? settingsUI.row : settingsUI.rowBare,
        className
      )}
    >
      <div className="flex-1 min-w-0">
        <div id={labelId} className={settingsUI.label}>{label}</div>
        {description && (
          <p className={cn(settingsUI.description, settingsUI.labelDescriptionGap)}>{description}</p>
        )}
      </div>
      <div data-layout="settings-control" className="shrink-0">
        <SettingsMenuSelect
          value={value}
          onValueChange={onValueChange}
          options={options}
          placeholder={placeholder}
          disabled={disabled}
          menuWidth={menuWidth}
          onHover={onHover}
          searchable={searchable}
          searchPlaceholder={searchPlaceholder}
          aria-describedby={labelId}
        />
      </div>
    </div>
  )
}
