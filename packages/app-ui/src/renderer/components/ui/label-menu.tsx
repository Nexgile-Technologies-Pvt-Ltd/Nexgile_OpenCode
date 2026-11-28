import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LabelIcon } from './label-icon'
import { extractLabelId, flattenLabels, type LabelConfig } from '@nexgile/shared/labels'
import { createLabelMenuItems, filterItems, segmentScore, type LabelMenuItem } from './label-menu-utils'
import { mentionTextFor, type MentionItemType } from './mention-menu'
import { getStatusIconStyle, type SessionStatus } from '@/config/session-status-config'
import {
  INLINE_MENU_ITEM,
  INLINE_MENU_ITEM_SELECTED,
  INLINE_MENU_LIST,
  INLINE_MENU_ORIGIN,
  INLINE_MENU_SECTION_LABEL,
  INLINE_MENU_SEPARATOR,
  INLINE_MENU_SURFACE,
} from './inline-menu-styles'

export { createLabelMenuItems, filterItems, type LabelMenuItem } from './label-menu-utils'

// ============================================================================
// Context items (`#` context providers: specs today; steering files etc. later)
// ============================================================================

/**
 * An item the `#` menu adds to the message as a context mention (e.g. a spec →
 * `[spec:<name>]`). New kinds only need: a MentionItemType, a mention text in
 * `mentionTextFor`, and items passed in `contextItems`.
 */
export interface InlineContextItem {
  /** Mention kind (also matched by the filter, so `#spec` lists all specs) */
  type: MentionItemType
  id: string
  label: string
  description?: string
  icon?: React.ReactNode
  /** Short kind name shown at the end of the row (e.g. "Spec") */
  kindLabel?: string
}

/** Filter context items by label, id or kind (`#spec` → every spec). */
export function filterContextItems(items: InlineContextItem[], filter: string): InlineContextItem[] {
  const segment = filter.toLowerCase().trim()
  if (!segment) return items
  const scored: { item: InlineContextItem; score: number }[] = []
  for (const item of items) {
    const score = Math.max(
      segmentScore(item.label, segment),
      segmentScore(item.id, segment),
      item.type.startsWith(segment) ? 2 : 0,
    )
    if (score > 0) scored.push({ item, score })
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label))
  return scored.map(s => s.item)
}

// ============================================================================
// Types
// ============================================================================

export interface InlineLabelMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: LabelMenuItem[]
  onSelect: (labelId: string) => void
  /** Called when user picks "Add New Label" (receives the current filter text as prefill) */
  onAddLabel?: (prefill: string) => void
  filter?: string
  position: { x: number; y: number }
  className?: string
  // ── State selection (optional — when provided, shows a "States" section) ──
  /** Available workflow states to show in the menu */
  states?: SessionStatus[]
  /** Currently active state ID (shows checkmark) */
  activeStateId?: string
  /** Callback when a state is selected */
  onSelectState?: (stateId: string) => void
  // ── Context providers (optional — shows a "Context" section: #code, #current…) ──
  contextProviders?: InlineContextProviderItem[]
  /** Callback when a context provider is picked; inserts its `#token` */
  onSelectContext?: (providerId: string) => void
  /** Context items listed before the providers (e.g. specs → `[spec:<name>]`) */
  contextItems?: InlineContextItem[]
  /** Callback when a context item is picked; inserts its mention */
  onSelectContextItem?: (item: InlineContextItem) => void
}

/** A `#token` context provider offered in the # menu (see lib/chat-context.ts). */
export interface InlineContextProviderItem {
  id: string
  /** Shown after `#` when it differs from the id (`git diff`) */
  label?: string
  /** Description, or live status such as "1,204 files indexed" */
  description: string
  /** It can't be used right now (no project folder…); the description says why */
  unavailable?: boolean
}

// ============================================================================
// Shared Styles (matching slash-command-menu and mention-menu)
// ============================================================================

const MENU_CONTAINER_STYLE = cn(INLINE_MENU_SURFACE, INLINE_MENU_ORIGIN)
const MENU_LIST_STYLE = cn(INLINE_MENU_LIST, 'max-h-[240px]')
const MENU_ITEM_STYLE = cn(INLINE_MENU_ITEM, 'gap-2.5')
const MENU_ITEM_SELECTED = INLINE_MENU_ITEM_SELECTED

// ============================================================================
// Filter utilities
// ============================================================================

/**
 * Filter states by a simple text match on the state label.
 * Uses the same segmentScore logic for consistency with label filtering.
 */
export function filterSessionStatuses(states: SessionStatus[], filter: string): SessionStatus[] {
  if (!filter) return states

  const segments = filter.toLowerCase().split('/').map(s => s.trim()).filter(Boolean)
  if (segments.length === 0) return states

  // States are flat (no hierarchy), so just match the first segment against the label
  const segment = segments[0]
  const scored: { state: SessionStatus; score: number }[] = []

  for (const state of states) {
    const score = segmentScore(state.label, segment)
    if (score > 0) {
      scored.push({ state, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.state.label.localeCompare(b.state.label))
  return scored.map(s => s.state)
}

// ============================================================================
// InlineLabelMenu Component
// ============================================================================

/**
 * Inline autocomplete menu for labels and states, triggered by # in the input.
 * When states are provided, shows a "States" section above the labels section.
 * Appears above the cursor position and allows keyboard navigation across both sections.
 */
export function InlineLabelMenu({
  open,
  onOpenChange,
  items,
  onSelect,
  onAddLabel,
  filter = '',
  position,
  className,
  states = [],
  activeStateId,
  onSelectState,
  contextProviders = [],
  onSelectContext,
  contextItems = [],
  onSelectContextItem,
}: InlineLabelMenuProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const filteredItems = filterItems(items, filter)
  const filteredStates_ = filterSessionStatuses(states, filter)
  const filteredContexts = contextProviders.filter(p => p.id.startsWith(filter.toLowerCase()) || (p.label ?? '').startsWith(filter.toLowerCase()))
  const filteredContextItems = onSelectContextItem ? filterContextItems(contextItems, filter) : []
  const contextItemCount = filteredContextItems.length
  const contextCount = contextItemCount + filteredContexts.length

  // Build a unified flat index for keyboard navigation:
  // [context items][context providers][states][labels]
  const totalItemCount = contextCount + filteredStates_.length + filteredItems.length

  // When no items exist at all but onAddLabel is provided, show the "Add New Label" row
  const showAddLabel = totalItemCount === 0 && !!onAddLabel

  // Reset selection when filter changes
  React.useEffect(() => {
    setSelectedIndex(0)
  }, [filter])

  // Scroll selected item into view
  React.useEffect(() => {
    if (!listRef.current) return
    const selectedEl = listRef.current.querySelector('[data-selected="true"]')
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  // Keyboard navigation (unified across states and labels)
  React.useEffect(() => {
    if (!open) return
    if (totalItemCount === 0 && !showAddLabel) return

    const handleKeyDown = (e: KeyboardEvent) => {
      // Shift+Tab moves up the list, as in a listbox; it never picks an item or reaches the
      // Cycle Permissions shortcut while the menu is open (NAM-01-12)
      switch (e.key === 'Tab' && e.shiftKey ? 'ArrowUp' : e.key) {
        case 'ArrowDown':
          e.preventDefault()
          if (!showAddLabel) {
            setSelectedIndex(prev => (prev < totalItemCount - 1 ? prev + 1 : 0))
          }
          break
        case 'ArrowUp':
          e.preventDefault()
          if (!showAddLabel) {
            setSelectedIndex(prev => (prev > 0 ? prev - 1 : totalItemCount - 1))
          }
          break
        case 'Enter':
        case 'Tab':
          e.preventDefault()
          if (showAddLabel) {
            onAddLabel?.(filter)
            onOpenChange(false)
          } else if (selectedIndex < contextCount) {
            if (selectedIndex < contextItemCount) {
              // Selected item is a context item (e.g. a spec)
              onSelectContextItem?.(filteredContextItems[selectedIndex]!)
            } else {
              // Selected item is a context provider
              onSelectContext?.(filteredContexts[selectedIndex - contextItemCount]!.id)
            }
            onOpenChange(false)
          } else if (selectedIndex < contextCount + filteredStates_.length) {
            // Selected item is a state
            onSelectState?.(filteredStates_[selectedIndex - contextCount].id)
            onOpenChange(false)
          } else {
            // Selected item is a label
            const labelIndex = selectedIndex - contextCount - filteredStates_.length
            if (filteredItems[labelIndex]) {
              onSelect(filteredItems[labelIndex].id)
              onOpenChange(false)
            }
          }
          break
        case 'Escape':
          e.preventDefault()
          onOpenChange(false)
          break
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, filteredContextItems, contextItemCount, onSelectContextItem, filteredContexts, contextCount, filteredStates_, filteredItems, totalItemCount, selectedIndex, onSelect, onSelectState, onSelectContext, onAddLabel, onOpenChange, showAddLabel, filter])

  // Close on click outside
  React.useEffect(() => {
    if (!open) return

    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onOpenChange(false)
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open, onOpenChange])

  // Hide if not open, or if no items and no "Add New Label" fallback
  if (!open || (totalItemCount === 0 && !showAddLabel)) return null

  // Position menu above cursor
  const bottomPosition = typeof window !== 'undefined'
    ? window.innerHeight - Math.round(position.y) + 8
    : 0

  // Whether to show section headers (only when more than one section is present)
  const sectionCount = (contextCount > 0 ? 1 : 0) + (filteredStates_.length > 0 ? 1 : 0) + (filteredItems.length > 0 ? 1 : 0)
  const showSectionHeaders = sectionCount > 1

  return (
    <div
      ref={menuRef}
      data-inline-menu
      className={cn('fixed z-dropdown', MENU_CONTAINER_STYLE, className)}
      style={{ left: Math.round(position.x) - 10, bottom: bottomPosition, minWidth: 200, maxWidth: 260 }}
    >
      {/* Keep the keyboard in the composer when an entry is clicked: what the user types right after picking one follows it */}
      <div ref={listRef} className={MENU_LIST_STYLE} onMouseDown={(e) => e.preventDefault()}>
        {showAddLabel ? (
          /* "Add New Label" fallback row when nothing matches the filter */
          <div
            data-selected="true"
            onClick={() => {
              onAddLabel?.(filter)
              onOpenChange(false)
            }}
            className={cn(MENU_ITEM_STYLE, MENU_ITEM_SELECTED)}
          >
            <div className="shrink-0 text-secondary">
              <Plus className="size-4" />
            </div>
            <span>{t('sidebarMenu.addNewLabel')}</span>
          </div>
        ) : (
          <>
            {/* ── Context section: context items (specs…), then providers (#code, #current…) ── */}
            {contextCount > 0 && (
              <div role="group" aria-label={t('workbench.contextSection')}>
                {showSectionHeaders && (
                  <div className={INLINE_MENU_SECTION_LABEL}>
                    {t('workbench.contextSection')}
                  </div>
                )}
                {filteredContextItems.map((item, index) => {
                  const isSelected = index === selectedIndex
                  return (
                    <div
                      key={`context-item-${item.type}-${item.id}`}
                      role="option"
                      aria-selected={isSelected}
                      data-selected={isSelected}
                      data-context-type={item.type}
                      onClick={() => {
                        onSelectContextItem?.(item)
                        onOpenChange(false)
                      }}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={cn(MENU_ITEM_STYLE, isSelected && MENU_ITEM_SELECTED)}
                    >
                      {item.icon && <span className="shrink-0 text-secondary">{item.icon}</span>}
                      <div className="flex-1 min-w-0 truncate">{item.label}</div>
                      {item.kindLabel && (
                        <span className="inline-flex h-5 shrink-0 items-center rounded-xs bg-fill-hover px-1.5 text-caption font-normal text-secondary">
                          {item.kindLabel}
                        </span>
                      )}
                    </div>
                  )
                })}
                {filteredContexts.map((provider, providerIndex) => {
                  const index = contextItemCount + providerIndex
                  const isSelected = index === selectedIndex
                  return (
                    <div
                      key={`context-${provider.id}`}
                      data-selected={isSelected}
                      role="option"
                      aria-selected={isSelected}
                      onClick={() => {
                        onSelectContext?.(provider.id)
                        onOpenChange(false)
                      }}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={cn(MENU_ITEM_STYLE, isSelected && MENU_ITEM_SELECTED)}
                    >
                      <span className="shrink-0 font-mono text-secondary">#</span>
                      <div className="flex-1 min-w-0 truncate">
                        <span>{provider.label ?? provider.id}</span>
                        <span className={provider.unavailable ? 'text-warning' : 'text-tertiary'}> · {provider.description}</span>
                      </div>
                    </div>
                  )
                })}
                {(filteredStates_.length > 0 || filteredItems.length > 0) && <div className={INLINE_MENU_SEPARATOR} />}
              </div>
            )}

            {/* ── States section ── */}
            {filteredStates_.length > 0 && (
              <>
                {showSectionHeaders && (
                  <div className={INLINE_MENU_SECTION_LABEL}>
                    States
                  </div>
                )}
                {filteredStates_.map((state, stateIndex) => {
                  const index = contextCount + stateIndex
                  const isSelected = index === selectedIndex
                  const isActive = state.id === activeStateId
                  return (
                    <div
                      key={`state-${state.id}`}
                      data-selected={isSelected}
                      onClick={() => {
                        onSelectState?.(state.id)
                        onOpenChange(false)
                      }}
                      onMouseEnter={() => setSelectedIndex(index)}
                      className={cn(
                        MENU_ITEM_STYLE,
                        isSelected && MENU_ITEM_SELECTED,
                        isActive && 'bg-fill-selected',
                      )}
                    >
                      {/* State icon with resolved color */}
                      <span
                        className="shrink-0 flex items-center w-4 h-4 [&>svg]:w-full [&>svg]:h-full [&>img]:w-full [&>img]:h-full [&>span]:text-sm"
                        style={getStatusIconStyle(state)}
                      >
                        {state.icon}
                      </span>
                      <div className="flex-1 min-w-0 truncate">{state.label}</div>
                      {/* Checkmark on active state */}
                      {isActive && (
                        <Check className="size-4 shrink-0 text-secondary" />
                      )}
                    </div>
                  )
                })}
              </>
            )}

            {/* ── Separator between sections ── */}
            {filteredStates_.length > 0 && filteredItems.length > 0 && (
              <div className={INLINE_MENU_SEPARATOR} />
            )}

            {/* ── Labels section ── */}
            {filteredItems.length > 0 && (
              <>
                {showSectionHeaders && (
                  <div className={INLINE_MENU_SECTION_LABEL}>
                    Labels
                  </div>
                )}
                {filteredItems.map((item, index) => {
                  // Offset index by state count for unified selectedIndex
                  const flatIndex = contextCount + filteredStates_.length + index
                  const isSelected = flatIndex === selectedIndex
                  return (
                    <div
                      key={item.id}
                      data-selected={isSelected}
                      onClick={() => {
                        onSelect(item.id)
                        onOpenChange(false)
                      }}
                      onMouseEnter={() => setSelectedIndex(flatIndex)}
                      className={cn(
                        MENU_ITEM_STYLE,
                        isSelected && MENU_ITEM_SELECTED
                      )}
                    >
                      {/* Label icon */}
                      <LabelIcon label={item.config} size="lg" />
                      {/* Label name with optional parent path */}
                      <div className="flex-1 min-w-0 truncate">
                        {item.parentPath && (
                          <span className="text-tertiary">{item.parentPath}</span>
                        )}
                        <span>{item.label}</span>
                      </div>
                    </div>
                  )
                })}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ============================================================================
// Hook: useInlineLabelMenu
// ============================================================================

/** Interface for elements compatible with this hook */
export interface LabelMenuInputElement {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
  value: string
  selectionStart: number
}

export interface UseInlineLabelMenuOptions {
  /** Ref to the input element */
  inputRef: React.RefObject<LabelMenuInputElement | null>
  /** Available labels (tree structure) */
  labels: LabelConfig[]
  /** Already-applied labels on the session (to exclude from menu) */
  sessionLabels?: string[]
  /** Callback when a label is selected */
  onSelect: (labelId: string) => void
  // ── State selection (optional — enables states in the # menu) ──
  /** Available workflow states */
  sessionStatuses?: SessionStatus[]
  /** Currently active state ID */
  activeStateId?: string
}

export interface UseInlineLabelMenuReturn {
  isOpen: boolean
  filter: string
  position: { x: number; y: number }
  items: LabelMenuItem[]
  /** Workflow states passed through for the menu component */
  states: SessionStatus[]
  /** Currently active state ID */
  activeStateId?: string
  handleInputChange: (value: string, cursorPosition: number) => void
  close: () => void
  /** Returns the cleaned input text after removing the #trigger text */
  handleSelect: (labelId: string) => string
  /** Returns the input text with the #trigger text replaced by `replacement`, and the caret position after it */
  replaceTrigger: (replacement: string) => { value: string; cursorPosition: number }
  /** Replace the #trigger text with the context item's mention (e.g. `[spec:name] `) */
  handleSelectContext: (item: InlineContextItem) => { value: string; cursorPosition: number }
}

/**
 * Hook that manages inline label/state menu state.
 * Detects # trigger in input text and shows a filterable menu of available labels and states.
 * Already-applied labels are excluded from the menu to prevent duplicates.
 */
export function useInlineLabelMenu({
  inputRef,
  labels,
  sessionLabels = [],
  onSelect,
  sessionStatuses = [],
  activeStateId,
}: UseInlineLabelMenuOptions): UseInlineLabelMenuReturn {
  const [isOpen, setIsOpen] = React.useState(false)
  const [filter, setFilter] = React.useState('')
  const [position, setPosition] = React.useState({ x: 0, y: 0 })
  const [hashStart, setHashStart] = React.useState(-1)
  // Store current input state for handleSelect
  const currentInputRef = React.useRef({ value: '', cursorPosition: 0 })

  // Build flat menu items from label tree, excluding plain labels already applied — by id, since older
  // sessions may store `bug::bug`. Valued labels stay listed: picking one opens its value editor.
  const items = React.useMemo(() => {
    const plainIds = new Set(flattenLabels(labels).filter(label => !label.valueType).map(label => label.id))
    return createLabelMenuItems(labels, sessionLabels.map(extractLabelId).filter(id => plainIds.has(id)))
  }, [labels, sessionLabels])

  const handleInputChange = React.useCallback((value: string, cursorPosition: number) => {
    // Store current state for handleSelect
    currentInputRef.current = { value, cursorPosition }

    const textBeforeCursor = value.slice(0, cursorPosition)
    // Match # at start of input or after whitespace, followed by optional filter text
    const hashMatch = textBeforeCursor.match(/(?:^|\s)#([\w\-\/]*)$/)

    if (hashMatch) {
      const filterText = hashMatch[1] || ''

      const matchStart = textBeforeCursor.lastIndexOf('#')
      setHashStart(matchStart)
      setFilter(filterText)

      if (inputRef.current) {
        // Try to get actual caret position
        const caretRect = inputRef.current.getCaretRect?.()
        if (caretRect && caretRect.x > 0) {
          setPosition({ x: caretRect.x, y: caretRect.y })
        } else {
          // Fallback: position at input element's left edge
          const rect = inputRef.current.getBoundingClientRect()
          const lineHeight = 20
          const linesBeforeCursor = textBeforeCursor.split('\n').length - 1
          setPosition({
            x: rect.left,
            y: rect.top + (linesBeforeCursor + 1) * lineHeight,
          })
        }
      }

      setIsOpen(true)
    } else {
      setIsOpen(false)
      setFilter('')
      setHashStart(-1)
    }
  }, [inputRef, items])

  // Handle label selection: remove #trigger text from input, call onSelect
  const handleSelect = React.useCallback((labelId: string): string => {
    let result = ''
    if (hashStart >= 0) {
      const { value: currentValue, cursorPosition } = currentInputRef.current
      const before = currentValue.slice(0, hashStart)
      const after = currentValue.slice(cursorPosition)
      result = (before + after).trim()
    }

    onSelect(labelId)
    setIsOpen(false)

    return result
  }, [onSelect, hashStart])

  // Handle context selection: replace the #trigger text with the item's mention
  const handleSelectContext = React.useCallback((item: InlineContextItem): { value: string; cursorPosition: number } => {
    const { value: currentValue, cursorPosition } = currentInputRef.current
    const mention = mentionTextFor(item)
    if (hashStart < 0) {
      return { value: currentValue + mention, cursorPosition: currentValue.length + mention.length }
    }
    const before = currentValue.slice(0, hashStart)
    const after = currentValue.slice(cursorPosition)
    setIsOpen(false)
    return { value: before + mention + after, cursorPosition: before.length + mention.length }
  }, [hashStart])

  const replaceTrigger = React.useCallback((replacement: string) => {
    const { value: currentValue, cursorPosition } = currentInputRef.current
    if (hashStart < 0) return { value: currentValue, cursorPosition }
    const before = currentValue.slice(0, hashStart)
    const after = currentValue.slice(cursorPosition)
    setIsOpen(false)
    return { value: before + replacement + after, cursorPosition: before.length + replacement.length }
  }, [hashStart])

  const close = React.useCallback(() => {
    setIsOpen(false)
    setFilter('')
    setHashStart(-1)
  }, [])

  return {
    isOpen,
    filter,
    position,
    items,
    states: sessionStatuses,
    activeStateId,
    handleInputChange,
    close,
    handleSelect,
    replaceTrigger,
    handleSelectContext,
  }
}
