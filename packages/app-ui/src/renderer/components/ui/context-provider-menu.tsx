/**
 * Composer helpers for the `#token` context providers of lib/chat-context.ts.
 *
 * - `useContextProviderStatuses` + `contextMenuItems`: the rows of the `#` menu's Context
 *   section. A provider with a `status` callback (`#codebase`: "1,204 files indexed") shows it
 *   instead of its static description while the menu is open; asking also warms it up, e.g.
 *   builds the codebase index while the user is still typing.
 * - `useContextArgumentMenu` + `InlineContextArgumentMenu`: for a provider with
 *   `suggestArguments`, typing after its token (`#codebase parseMen`) offers matching values
 *   (symbols from the index) and inserts the one picked.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Hash } from 'lucide-react'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import { cn } from '@/lib/utils'
import type {
  ChatContextArgumentSuggestion,
  ChatContextComposerState,
  ChatContextProvider,
  ChatContextProviderStatus,
} from '@/lib/chat-context'
import { listContextProviders } from '@/lib/chat-context'
import {
  INLINE_MENU_FITTED,
  INLINE_MENU_FOOTER,
  INLINE_MENU_ITEM,
  INLINE_MENU_ITEM_SELECTED,
  INLINE_MENU_LIST,
  INLINE_MENU_ORIGIN,
  INLINE_MENU_SECTION_LABEL,
  INLINE_MENU_SURFACE,
} from './inline-menu-styles'
import { inlineMenuBox, inlineMenuMaxHeight, inlineMenuPosition, type InlineMenuPosition } from './inline-menu-position'
import type { InlineContextProviderItem } from './label-menu'
import { isInputMethodKey } from '@nexgile/ui/input-method'

const CONTEXT_MENU_WIDTH = 360

// ============================================================================
// Context section of the # menu
// ============================================================================

/** The `#` menu rows: live status where a provider reports one, its description otherwise. */
export function contextMenuItems(
  providers: readonly ChatContextProvider[],
  statuses: Readonly<Record<string, ChatContextProviderStatus>>,
  t: (key: string, values?: Record<string, unknown>) => string,
): InlineContextProviderItem[] {
  return providers.map(provider => {
    const status = statuses[provider.id]
    return {
      id: provider.id,
      ...(provider.insertText ? { label: provider.insertText } : {}),
      description: status ? t(status.descriptionKey, status.values) : t(provider.descriptionKey),
      ...(status?.unavailable ? { unavailable: true } : {}),
    }
  })
}

/**
 * Statuses of the providers that report one, asked while `active` (the # menu is open) and
 * asked again every second while any is still getting ready.
 */
export function useContextProviderStatuses(
  state: ChatContextComposerState,
  active: boolean,
): Record<string, ChatContextProviderStatus> {
  const [statuses, setStatuses] = React.useState<Record<string, ChatContextProviderStatus>>({})
  const { sessionId, workingDirectory } = state

  React.useEffect(() => {
    if (!active) return
    const providers = listContextProviders().filter(provider => provider.status)
    if (providers.length === 0) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = async () => {
      const results = await Promise.all(providers.map(async provider => {
        try {
          return [provider.id, await provider.status!({ sessionId, workingDirectory })] as const
        } catch {
          return [provider.id, null] as const
        }
      }))
      if (cancelled) return
      const next: Record<string, ChatContextProviderStatus> = {}
      for (const [id, status] of results) if (status) next[id] = status
      setStatuses(next)
      if (Object.values(next).some(status => status.pending)) timer = setTimeout(load, 1000)
    }
    void load()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [active, sessionId, workingDirectory])

  return statuses
}

// ============================================================================
// Argument picker (`#provider <argument>`)
// ============================================================================

export interface ContextArgumentTrigger {
  providerId: string
  /** What was typed after the token so far */
  query: string
  /** Where the argument starts in the text */
  start: number
}

const ARGUMENT_TRIGGER = /(?:^|[\s(])#([a-z][\w-]*) ([^\s"'#]{2,200})$/i

/**
 * `#provider partial` right before the caret, for a provider that suggests arguments.
 * Exported for tests.
 */
export function parseContextArgumentTrigger(
  textBeforeCursor: string,
  suggests: (providerId: string) => boolean,
): ContextArgumentTrigger | null {
  const match = ARGUMENT_TRIGGER.exec(textBeforeCursor)
  if (!match) return null
  const providerId = match[1]!.toLowerCase()
  if (!suggests(providerId)) return null
  const query = match[2]!
  return { providerId, query, start: textBeforeCursor.length - query.length }
}

function providerSuggests(providerId: string): boolean {
  return listContextProviders().some(provider => provider.id === providerId && !!provider.suggestArguments)
}

export interface ContextArgumentInputElement {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
}

export interface UseContextArgumentMenuOptions extends ChatContextComposerState {
  inputRef: React.RefObject<ContextArgumentInputElement | null>
}

export interface UseContextArgumentMenuReturn {
  /** Open with at least one suggestion */
  isOpen: boolean
  providerId: string | null
  items: ChatContextArgumentSuggestion[]
  position: InlineMenuPosition
  handleInputChange: (value: string, cursorPosition: number) => void
  /** Replaces the partial argument with `value`; returns the new text and caret */
  handleSelect: (value: string) => { value: string; cursorPosition: number }
  close: () => void
}

export function useContextArgumentMenu({ inputRef, sessionId, workingDirectory }: UseContextArgumentMenuOptions): UseContextArgumentMenuReturn {
  const [trigger, setTrigger] = React.useState<ContextArgumentTrigger | null>(null)
  const [items, setItems] = React.useState<ChatContextArgumentSuggestion[]>([])
  const [position, setPosition] = React.useState<InlineMenuPosition>({ x: 0, y: 0 })
  const currentInputRef = React.useRef({ value: '', cursorPosition: 0 })
  const requestRef = React.useRef(0)
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)

  React.useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  const close = React.useCallback(() => {
    setTrigger(null)
    setItems([])
    requestRef.current++
    if (timerRef.current) clearTimeout(timerRef.current)
  }, [])

  const handleInputChange = React.useCallback((value: string, cursorPosition: number) => {
    currentInputRef.current = { value, cursorPosition }
    const parsed = parseContextArgumentTrigger(value.slice(0, cursorPosition), providerSuggests)
    if (!parsed) {
      close()
      return
    }
    setTrigger(parsed)

    if (inputRef.current) setPosition(inlineMenuPosition(inputRef.current))

    if (timerRef.current) clearTimeout(timerRef.current)
    const requestId = ++requestRef.current
    const provider = listContextProviders().find(p => p.id === parsed.providerId)
    timerRef.current = setTimeout(async () => {
      try {
        const results = await provider?.suggestArguments?.({ sessionId, workingDirectory, query: parsed.query })
        if (requestRef.current === requestId) setItems(results ?? [])
      } catch {
        if (requestRef.current === requestId) setItems([])
      }
    }, 120)
  }, [inputRef, sessionId, workingDirectory, close])

  const handleSelect = React.useCallback((argument: string) => {
    const { value, cursorPosition } = currentInputRef.current
    if (!trigger) return { value, cursorPosition }
    const inserted = /\s/.test(argument) ? `"${argument}" ` : `${argument} `
    const before = value.slice(0, trigger.start)
    const after = value.slice(cursorPosition).replace(/^ /, '')
    close()
    return { value: before + inserted + after, cursorPosition: before.length + inserted.length }
  }, [trigger, close])

  return {
    isOpen: !!trigger && items.length > 0,
    providerId: trigger?.providerId ?? null,
    items,
    position,
    handleInputChange,
    handleSelect,
    close,
  }
}

export interface InlineContextArgumentMenuProps {
  open: boolean
  providerId: string | null
  items: ChatContextArgumentSuggestion[]
  position: InlineMenuPosition
  onSelect: (value: string) => void
  onClose: () => void
}

export function InlineContextArgumentMenu({ open, providerId, items, position, onSelect, onClose }: InlineContextArgumentMenuProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const [selectedIndex, setSelectedIndex] = useChosenIndex(items)
  const provider = providerId ? listContextProviders().find(p => p.id === providerId) : undefined

  React.useEffect(() => {
    if (!open || items.length === 0) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isInputMethodKey(e)) return
      // Shift+Tab moves up the list, as in a listbox; it never picks an item or reaches the
      // Cycle Permissions shortcut while the menu is open (NAM-01-12)
      switch (e.key === 'Tab' && e.shiftKey ? 'ArrowUp' : e.key) {
        case 'ArrowDown':
          e.preventDefault()
          setSelectedIndex(prev => (prev < items.length - 1 ? prev + 1 : 0))
          break
        case 'ArrowUp':
          e.preventDefault()
          setSelectedIndex(prev => (prev > 0 ? prev - 1 : items.length - 1))
          break
        case 'Enter':
        case 'Tab':
          e.preventDefault()
          if (items[selectedIndex]) onSelect(items[selectedIndex].value)
          break
        case 'Escape':
          e.preventDefault()
          onClose()
          break
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [open, items, selectedIndex, setSelectedIndex, onSelect, onClose])

  React.useEffect(() => {
    if (!open) return
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) onClose()
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open, onClose])

  React.useEffect(() => {
    listRef.current?.querySelector('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedIndex])

  if (!open || !provider || items.length === 0) return null

  const bottomPosition = typeof window !== 'undefined' ? window.innerHeight - Math.round(position.y) + 8 : 0
  const token = `#${provider.insertText ?? provider.id}`
  const { left, width } = inlineMenuBox(position, CONTEXT_MENU_WIDTH)

  return (
    <div
      ref={menuRef}
      data-inline-menu
      className={cn('fixed z-dropdown', INLINE_MENU_SURFACE, INLINE_MENU_ORIGIN, INLINE_MENU_FITTED)}
      style={{ left, bottom: bottomPosition, maxHeight: inlineMenuMaxHeight(position), minWidth: 240, maxWidth: width }}
    >
      <div className={cn(INLINE_MENU_SECTION_LABEL, 'px-3')}>{token}</div>
      <div ref={listRef} data-menu-list role="listbox" aria-label={t('chatContext.argumentMenuLabel', { token })} className={cn(INLINE_MENU_LIST, 'max-h-[240px] pt-0')}>
        {items.map((item, index) => {
          const isSelected = index === selectedIndex
          return (
            <div
              key={`${index}-${item.value}`}
              role="option"
              aria-selected={isSelected}
              data-selected={isSelected}
              onMouseDown={e => e.preventDefault()}
              onClick={() => onSelect(item.value)}
              onMouseEnter={() => setSelectedIndex(index)}
              className={cn(INLINE_MENU_ITEM, 'gap-2.5', isSelected && INLINE_MENU_ITEM_SELECTED)}
            >
              <Hash className="size-4 shrink-0 text-secondary" aria-hidden />
              <span className="shrink-0 truncate max-w-[180px]">{item.label}</span>
              {item.detail && <span className="min-w-0 truncate text-label-sm text-tertiary">{item.detail}</span>}
            </div>
          )
        })}
      </div>
      {provider.argumentHintKey && (
        <div className={INLINE_MENU_FOOTER}>{t(provider.argumentHintKey)}</div>
      )}
    </div>
  )
}
