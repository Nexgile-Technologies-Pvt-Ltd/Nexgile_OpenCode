import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/utils'
import { FadingText } from '@/components/ui/fading-text'
import { FileName } from '@/components/ui/file-path'
import { SkillAvatar } from '@/components/ui/skill-avatar'
import { SourceAvatar } from '@/components/ui/source-avatar'
import type { LoadedSkill, LoadedSource, FileSearchResult } from '../../../shared/types'
import { AGENTS_PLUGIN_NAME } from '@nexgile/shared/skills/types'
import { useChosenIndex } from '@nexgile/ui/chosen-index'
import {
  INLINE_MENU_FITTED,
  INLINE_MENU_ITEM,
  INLINE_MENU_ITEM_SELECTED,
  INLINE_MENU_LIST,
  INLINE_MENU_ORIGIN,
  INLINE_MENU_SECTION_LABEL,
  INLINE_MENU_SURFACE,
} from './inline-menu-styles'
import type { CoworkSpecsFound } from '@nexgile/shared/specs/cowork-specs'
import type { MapOffer } from '@nexgile/shared/databases'
import { builtIn } from '@nexgile/shared/i18n/built-in'
import { Blocks, Calculator, FileText, ListTodo, Table2 } from 'lucide-react'
import { answersFor, fileItems, filterSections, mapItems, narrowed, specsItems, type FileAnswer } from './mention-search'
import { isInputMethodKey } from '@nexgile/ui/input-method'
import { mentionTrigger } from './menu-trigger'
import { inlineMenuBox, inlineMenuMaxHeight, inlineMenuPosition, type InlineMenuPosition } from './inline-menu-position'

// ============================================================================
// Types
// ============================================================================

/**
 * Mention kinds. `@` lists skills, sources, files and folders; the `#` context menu
 * (label-menu.tsx, InlineContextItem) lists context providers such as specs.
 */
export type MentionItemType = 'skill' | 'source' | 'file' | 'folder' | 'spec' | 'steering'

/**
 * Bracket mention text for an item (with a trailing space), e.g. `[spec:dark-mode] `.
 * Skills need their plugin qualifier and are built in useInlineMention.
 */
export function mentionTextFor(item: { type: MentionItemType; id: string }): string {
  return `[${item.type}:${item.id}] `
}

export interface MentionItem {
  id: string
  /** `work_item`, `spec_document`: something of Specs (CWK-1), and `map_entry`: a number or a thing of the company map (USE-1). Their own name goes into the message as it is. */
  type: MentionItemType | 'work_item' | 'spec_document' | 'map_entry'
  label: string
  description?: string
  // Type-specific data
  skill?: LoadedSkill
  source?: LoadedSource
  file?: { path: string; type: 'file' | 'directory'; relativePath: string }
  found?: CoworkSpecsFound
  offer?: MapOffer
}

export interface MentionSection {
  id: string
  label: string
  items: MentionItem[]
}

export interface InlineMentionMenuProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sections: MentionSection[]
  onSelect: (item: MentionItem) => void
  filter?: string
  position: InlineMenuPosition
  workspaceId?: string
  maxWidth?: number
  className?: string
  /** Whether file search is in progress */
  isSearching?: boolean
  /** Work items and specs can be mentioned too */
  withSpecs?: boolean
  /** Numbers and things of the company map can be mentioned too */
  withMap?: boolean
}

// ============================================================================
// Shared Styles
// ============================================================================

const MENU_CONTAINER_STYLE = cn(INLINE_MENU_SURFACE, INLINE_MENU_ORIGIN)
const MENU_LIST_STYLE = cn(INLINE_MENU_LIST, 'max-h-[240px]')
const MENU_ITEM_STYLE = cn(INLINE_MENU_ITEM, 'gap-2.5')
const MENU_ITEM_SELECTED = INLINE_MENU_ITEM_SELECTED
// Type chip shown to the right of each item label (e.g. "Skill", "Source")
// Secondary, not tertiary: on a fill over the dark floating menu, tertiary measured 4.46:1 (just under AA)
const MENU_TYPE_BADGE = 'inline-flex h-5 shrink-0 items-center rounded-xs bg-fill-hover px-1.5 text-caption font-normal text-secondary'

// ============================================================================
// Path utilities
// ============================================================================

/** Extract parent directory from a relative path (e.g. "src/components/Button.tsx" → "src/components/") */
function getParentDir(relativePath: string): string {
  const lastSlash = relativePath.lastIndexOf('/')
  if (lastSlash <= 0) return ''
  return relativePath.slice(0, lastSlash + 1)
}

function flattenItems(sections: MentionSection[]): MentionItem[] {
  return sections.flatMap(section => section.items)
}

// ============================================================================
// InlineMentionMenu Component
// ============================================================================

export function InlineMentionMenu({
  open,
  onOpenChange,
  sections,
  onSelect,
  filter = '',
  position,
  workspaceId,
  // as wide as the menu of /: names that begin alike are told apart by their end
  maxWidth = 380,
  className,
  withSpecs,
  withMap,
}: InlineMentionMenuProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const [selectedIndex, setSelectedIndex] = useChosenIndex(open ? filter : null)
  const filteredSections = filterSections(sections, filter)
  const flatItems = flattenItems(filteredSections)

  // Keyboard navigation
  // Don't attach listener when no items - allows Enter to propagate to input handler
  React.useEffect(() => {
    if (!open || flatItems.length === 0) return

    const handleKeyDown = (e: KeyboardEvent) => {
      if (isInputMethodKey(e)) return
      // Shift+Tab moves up the list, as in a listbox; it never picks an item or reaches the
      // Cycle Permissions shortcut while the menu is open (NAM-01-12)
      switch (e.key === 'Tab' && e.shiftKey ? 'ArrowUp' : e.key) {
        case 'ArrowDown':
          e.preventDefault()
          setSelectedIndex(prev => (prev < flatItems.length - 1 ? prev + 1 : 0))
          break
        case 'ArrowUp':
          e.preventDefault()
          setSelectedIndex(prev => (prev > 0 ? prev - 1 : flatItems.length - 1))
          break
        case 'Enter':
        case 'Tab':
          e.preventDefault()
          if (flatItems[selectedIndex]) {
            onSelect(flatItems[selectedIndex])
            onOpenChange(false)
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
  }, [open, flatItems, selectedIndex, setSelectedIndex, onSelect, onOpenChange])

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

  // Scroll selected item into view when navigating with keyboard
  React.useEffect(() => {
    if (!listRef.current) return
    const selectedEl = listRef.current.querySelector('[data-selected="true"]')
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedIndex])

  if (!open) return null

  // Calculate bottom position from window height (menu appears above cursor)
  const bottomPosition = typeof window !== 'undefined'
    ? window.innerHeight - Math.round(position.y) + 8
    : 0

  return (
    <div
      ref={menuRef}
      data-inline-menu
      className={cn('fixed z-dropdown', MENU_CONTAINER_STYLE, INLINE_MENU_FITTED, className)}
      style={{
        ...inlineMenuBox(position, maxWidth),
        bottom: bottomPosition,
        maxHeight: inlineMenuMaxHeight(position),
      }}
    >
      {/* Menu header — sticky above scroll area */}
      <div className={cn(INLINE_MENU_SECTION_LABEL, 'px-3')}>
        {t(withSpecs ? (withMap ? 'chat.mentionWithMapAndSpecs' : 'chat.mentionWithSpecs') : withMap ? 'chat.mentionWithMap' : 'chat.mentionFilesSkillsSources')}
      </div>

      <div ref={listRef} data-menu-list className={cn(MENU_LIST_STYLE, 'pt-0')}>
        {flatItems.length === 0 && filter && (
          <div className="px-2 py-2 text-label-sm text-tertiary">{t('chat.noResults')}</div>
        )}
        {flatItems.map((item, itemIndex) => {
          const isSelected = itemIndex === selectedIndex

          return (
            <div
              key={`${item.type}-${item.id}`}
              data-selected={isSelected}
              onClick={() => {
                onSelect(item)
                onOpenChange(false)
              }}
              onMouseEnter={() => setSelectedIndex(itemIndex)}
              className={cn(
                MENU_ITEM_STYLE,
                isSelected && MENU_ITEM_SELECTED
              )}
            >
              {/* Icon based on type */}
              <div className="shrink-0">
                {item.type === 'skill' && item.skill && (
                  <SkillAvatar skill={item.skill} size="sm" workspaceId={workspaceId} />
                )}
                {item.type === 'source' && item.source && (
                  <SourceAvatar source={item.source} size="sm" />
                )}
                {item.type === 'folder' && (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" className="text-secondary">
                    <path d="M20.5 10C20.5 9.07003 20.5 8.60504 20.3978 8.22354C20.1204 7.18827 19.3117 6.37962 18.2765 6.10222C17.895 6 17.43 6 16.5 6H13.1008C12.4742 6 12.1609 6 11.8739 5.91181C11.6824 5.85298 11.5009 5.76572 11.3353 5.65295C11.0871 5.48389 10.8914 5.23926 10.5 4.75L10.4095 4.63693C10.107 4.25881 9.9558 4.06975 9.7736 3.92674C9.54464 3.74703 9.27921 3.61946 8.99585 3.55294C8.77037 3.5 8.52825 3.5 8.04402 3.5C6.60485 3.5 5.88527 3.5 5.32008 3.74178C4.61056 4.0453 4.0453 4.61056 3.74178 5.32008C3.5 5.88527 3.5 6.60485 3.5 8.04402V10M9.46502 20.5H14.535C16.9102 20.5 18.0978 20.5 18.9301 19.8113C19.7624 19.1226 19.9846 17.9559 20.429 15.6227L20.8217 13.5613C21.1358 11.9121 21.2929 11.0874 20.843 10.5437C20.393 10 19.5536 10 17.8746 10H6.12537C4.44643 10 3.60696 10 3.15704 10.5437C2.70713 11.0874 2.8642 11.9121 3.17835 13.5613L3.57099 15.6227C4.01541 17.9559 4.23763 19.1226 5.06992 19.8113C5.90221 20.5 7.08981 20.5 9.46502 20.5Z"/>
                  </svg>
                )}
                {item.type === 'file' && (
                  <FileMenuIcon name={item.label} />
                )}
                {item.type === 'work_item' && <ListTodo className="size-4 text-secondary" strokeWidth={1.5} aria-hidden />}
                {item.type === 'spec_document' && <FileText className="size-4 text-secondary" strokeWidth={1.5} aria-hidden />}
                {item.offer && <MapKindIcon kind={item.offer.kind} />}
              </div>

              {/* Label and optional path/badge */}
              {(item.type === 'file' || item.type === 'folder') ? (
                <>
                  {/* File/folder: filename then parent path fading out on overflow */}
                  <span className="flex max-w-full shrink-0" title={item.file?.relativePath}><FileName name={item.label} /></span>
                  {item.file?.relativePath && getParentDir(item.file.relativePath) && (
                    <FadingText className="text-label-sm text-tertiary min-w-0" fadeWidth={20}>
                      {getParentDir(item.file.relativePath)}
                    </FadingText>
                  )}
                </>
              ) : (
                <>
                  {/* Skill/source: label with type badge */}
                  <div className={cn("flex-1 min-w-0", item.offer?.about && "py-1")}>
                    <span className="truncate block" title={item.label}>{item.label}</span>
                    {item.offer?.about && <span className="truncate block text-label-sm text-tertiary">{item.offer.about}</span>}
                  </div>
                  <span className={MENU_TYPE_BADGE}>
                    {item.offer ? t(`chat.mentionMap.${item.offer.kind}`) : item.found
                      ? item.found.kind === 'item' ? item.found.text : `${t(`chat.mentionSpecs.${item.found.kind}`)} · ${item.found.project}`
                      : item.type === 'skill' ? t('common.skill') : t('common.source')}
                  </span>
                </>
              )}
            </div>
          )
        })}

      </div>
    </div>
  )
}

function MapKindIcon({ kind }: { kind: MapOffer['kind'] }) {
  const Icon = kind === 'number' ? Calculator : kind === 'thing' ? Blocks : Table2
  return <Icon className="size-4 text-secondary" strokeWidth={1.5} aria-hidden />
}

// ============================================================================
// File icon component - picks icon variant based on file extension
// ============================================================================

/** Known code file extensions that get the code file icon (< >) */
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'py', 'rs', 'go', 'java', 'rb', 'swift', 'kt',
  'c', 'cpp', 'h', 'hpp', 'cs',
  'css', 'scss', 'less', 'html', 'vue', 'svelte',
  'json', 'yaml', 'yml', 'toml', 'xml',
  'sh', 'bash', 'zsh', 'fish',
  'md', 'mdx',
  'sql', 'graphql', 'proto',
])

/** Known image file extensions that get the image icon */
const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'bmp', 'tiff', 'tif', 'avif', 'heic', 'heif',
])

function getFileIconType(name: string): 'code' | 'image' | 'generic' {
  const ext = name.split('.').pop()?.toLowerCase()
  if (!ext) return 'generic'
  if (CODE_EXTENSIONS.has(ext)) return 'code'
  if (IMAGE_EXTENSIONS.has(ext)) return 'image'
  return 'generic'
}

/** Renders the appropriate file icon based on extension (code, image, or generic) */
function FileMenuIcon({ name }: { name: string }) {
  const iconType = getFileIconType(name)

  if (iconType === 'code') {
    // Code file icon (document with < > brackets)
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-secondary">
        <path d="M10.5 2.5C12.1569 2.5 13.5 3.84315 13.5 5.5V6.1C13.5 6.4716 13.5 6.6574 13.5246 6.81287C13.6602 7.66865 14.3313 8.33983 15.1871 8.47538C15.3426 8.5 15.5284 8.5 15.9 8.5H16.5C18.1569 8.5 19.5 9.84315 19.5 11.5M10.5 12.8799C9.70024 13.2985 9.10807 13.8275 8.64232 14.5478C8.51063 14.7515 8.44479 14.8533 8.44489 15.0011C8.44498 15.1488 8.51099 15.2506 8.643 15.4542C9.1095 16.1736 9.70167 16.7028 10.5 17.1225M13.5 12.8799C14.2998 13.2985 14.8919 13.8275 15.3577 14.5478C15.4894 14.7515 15.5552 14.8533 15.5551 15.0011C15.555 15.1488 15.489 15.2506 15.357 15.4542C14.8905 16.1736 14.2983 16.7028 13.5 17.1225M10.9645 2.5H10.6678C8.64635 2.5 7.63561 2.5 6.84835 2.85692C5.96507 3.25736 5.25736 3.96507 4.85692 4.84835C4.5 5.63561 4.5 6.64635 4.5 8.66781V14C4.5 17.2875 4.5 18.9312 5.40796 20.0376C5.57418 20.2401 5.75989 20.4258 5.96243 20.592C7.06878 21.5 8.71252 21.5 12 21.5C15.2875 21.5 16.9312 21.5 18.0376 20.592C18.2401 20.4258 18.4258 20.2401 18.592 20.0376C19.5 18.9312 19.5 17.2875 19.5 14V11.0355C19.5 10.0027 19.5 9.48628 19.4176 8.99414C19.2671 8.09576 18.9141 7.24342 18.3852 6.50177C18.0955 6.09549 17.7303 5.73032 17 5C16.2697 4.26968 15.9045 3.90451 15.4982 3.6148C14.7566 3.08595 13.9042 2.7329 13.0059 2.58243C12.5137 2.5 11.9973 2.5 10.9645 2.5Z"/>
      </svg>
    )
  }

  if (iconType === 'image') {
    // Image file icon (landscape frame with mountain/sun)
    return (
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-secondary">
        <path d="M8 8.5C8 8.77614 7.77614 9 7.5 9C7.22386 9 7 8.77614 7 8.5C7 8.22386 7.22386 8 7.5 8C7.77614 8 8 8.22386 8 8.5Z" fill="currentColor"/>
        <path d="M20.9998 16.1004L17.9497 13.0503C16.6163 11.7169 15.9496 11.0503 15.1212 11.0503C14.2928 11.0503 13.6261 11.7169 12.2928 13.0503L5.34323 20M8 8.5C8 8.77614 7.77614 9 7.5 9C7.22386 9 7 8.77614 7 8.5C7 8.22386 7.22386 8 7.5 8C7.77614 8 8 8.22386 8 8.5ZM10.5 20.5H13.5C17.2712 20.5 19.1569 20.5 20.3284 19.3284C21.5 18.1569 21.5 16.2712 21.5 12.5V11.5C21.5 7.72876 21.5 5.84315 20.3284 4.67157C19.1569 3.5 17.2712 3.5 13.5 3.5H10.5C6.72876 3.5 4.84315 3.5 3.67157 4.67157C2.5 5.84315 2.5 7.72876 2.5 11.5V12.5C2.5 16.2712 2.5 18.1569 3.67157 19.3284C4.84315 20.5 6.72876 20.5 10.5 20.5Z"/>
      </svg>
    )
  }

  // Generic file icon (document with folded corner)
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-secondary">
      <path d="M10.5 2.5C12.1569 2.5 13.5 3.84315 13.5 5.5V6.1C13.5 6.4716 13.5 6.6574 13.5246 6.81287C13.6602 7.66865 14.3313 8.33983 15.1871 8.47538C15.3426 8.5 15.5284 8.5 15.9 8.5H16.5C18.1569 8.5 19.5 9.84315 19.5 11.5M9 16H15M9 12H10M10.9645 2.5H10.6678C8.64635 2.5 7.63561 2.5 6.84835 2.85692C5.96507 3.25736 5.25736 3.96507 4.85692 4.84835C4.5 5.63561 4.5 6.64635 4.5 8.66781V14C4.5 17.2875 4.5 18.9312 5.40796 20.0376C5.57418 20.2401 5.75989 20.4258 5.96243 20.592C7.06878 21.5 8.71252 21.5 12 21.5C15.2875 21.5 16.9312 21.5 18.0376 20.592C18.2401 20.4258 18.4258 20.2401 18.592 20.0376C19.5 18.9312 19.5 17.2875 19.5 14V11.0355C19.5 10.0027 19.5 9.48628 19.4176 8.99414C19.2671 8.09576 18.9141 7.24342 18.3852 6.50177C18.0955 6.09549 17.7303 5.73032 17 5C16.2697 4.26968 15.9045 3.90451 15.4982 3.6148C14.7566 3.08595 13.9042 2.7329 13.0059 2.58243C12.5137 2.5 11.9973 2.5 10.9645 2.5Z"/>
    </svg>
  )
}

// ============================================================================
// Hook for managing inline mention state
// ============================================================================

/** Interface for elements that can be used with useInlineMention */
export interface MentionInputElement {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
  value: string
  selectionStart: number
}

export interface UseInlineMentionOptions {
  /** Ref to input element (textarea or RichTextInput handle) */
  inputRef: React.RefObject<MentionInputElement | null>
  skills: LoadedSkill[]
  sources: LoadedSource[]
  /** Base path for file search (working directory) */
  basePath?: string
  onSelect: (item: MentionItem) => void
  /** Workspace ID for fully-qualified skill names */
  workspaceId?: string
  /** Finds work items and spec documents (CWK-1), when the chat knows the specs of its repository */
  findSpecs?: (words: string) => Promise<CoworkSpecsFound[]>
  /** Finds numbers and things of the company map (USE-1), where this person may ask about them */
  findInMap?: ((words: string) => Promise<readonly MapOffer[]>) | null
  /** They come before everything else: the chat is there to ask for numbers */
  isMapFirst?: boolean
}
/** What is asked for elsewhere for each query, beside the files. */
type Searched = 'specs' | 'map'
const NOTHING_FOUND: Readonly<Record<Searched, MentionItem[]>> = { specs: [], map: [] }

export interface UseInlineMentionReturn {
  isOpen: boolean
  filter: string
  position: InlineMenuPosition
  sections: MentionSection[]
  /** Whether file search is in progress */
  isSearching: boolean
  /** Whether the menu shows something to choose */
  hasResults: boolean
  handleInputChange: (value: string, cursorPosition: number) => void
  close: () => void
  handleSelect: (item: MentionItem) => { value: string; cursorPosition: number }
}

export function useInlineMention({
  inputRef,
  skills,
  sources,
  basePath,
  onSelect,
  workspaceId,
  findSpecs,
  findInMap,
  isMapFirst = false,
}: UseInlineMentionOptions): UseInlineMentionReturn {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = React.useState(false)
  const [filter, setFilter] = React.useState('')
  // committedFilter: only updates when IPC returns (or immediately when no IPC needed).
  // Prevents visual jumps — the menu shows all items until results are ready,
  // then applies filter + file results in a single frame.
  const [committedFilter, setCommittedFilter] = React.useState('')
  const [position, setPosition] = React.useState<InlineMenuPosition>({ x: 0, y: 0 })
  const [atStart, setAtStart] = React.useState(-1)
  const [fileResults, setFileResults] = React.useState<MentionItem[]>([])
  const [searched, setSearched] = React.useState(NOTHING_FOUND)
  const fileSearchTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchTimeout = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const [isSearching, setIsSearching] = React.useState(false)
  // The runner's last answer in this menu session: narrowed here while it holds every match
  // (`answersFor`), without waiting for another round-trip. Cleared when the menu closes.
  const fileAnswer = React.useRef<FileAnswer | null>(null)
  // The search whose answer is awaited: an older one's answer is not shown
  const fileSearch = React.useRef(0)
  // Store current input state for handleSelect
  const currentInputRef = React.useRef({ value: '', cursorPosition: 0 })

  // Cleanup pending timeout on unmount
  React.useEffect(() => {
    return () => {
      if (fileSearchTimeout.current) {
        clearTimeout(fileSearchTimeout.current)
      }
      if (searchTimeout.current) clearTimeout(searchTimeout.current)
    }
  }, [])

  const searches = React.useMemo((): Array<{ of: Searched; find(words: string): Promise<MentionItem[]> }> => [
    ...(findSpecs ? [{ of: 'specs' as const, find: async (words: string) => specsItems(await findSpecs(words)) }] : []),
    ...(findInMap ? [{ of: 'map' as const, find: async (words: string) => mapItems(await findInMap(words)) }] : []),
  ], [findSpecs, findInMap])

  // Build sections from available data (skills, sources, and file search results)
  const sections = React.useMemo((): MentionSection[] => {
    const result: MentionSection[] = []

    const ofMap = searched.map.length > 0 ? [{ id: 'map', label: t('mentions.group.map'), items: searched.map }] : []
    if (isMapFirst) result.push(...ofMap)

    // What the team has in Specs, first: it is there only where the chat knows it
    if (searched.specs.length > 0) {
      result.push({ id: 'specs', label: t('mentions.group.specs'), items: searched.specs })
    }

    // Skills section
    if (skills.length > 0) {
      result.push({
        id: 'skills',
        label: t('mentions.group.skills'),
        items: skills.map(skill => ({
          id: skill.slug,
          type: 'skill' as const,
          label: skill.metadata.name,
          description: builtIn(skill.metadata.description),
          skill,
        })),
      })
    }

    // Sources section
    if (sources.length > 0) {
      result.push({
        id: 'sources',
        label: t('mentions.group.sources'),
        items: sources
          .filter(source => source.config.slug && source.config.name)
          .map(source => ({
            id: source.config.slug,
            type: 'source' as const,
            label: source.config.name,
            description: source.config.tagline,
            source,
          })),
      })
    }

    // Files section (from async search results)
    if (fileResults.length > 0) {
      result.push({
        id: 'files',
        label: t('mentions.group.files'),
        items: fileResults,
      })
    }
    if (!isMapFirst) result.push(...ofMap)

    return result
  }, [skills, sources, fileResults, searched, isMapFirst])

  /** No file is shown, and none is waited for. */
  const dropFiles = React.useCallback(() => {
    if (fileSearchTimeout.current) {
      clearTimeout(fileSearchTimeout.current)
      fileSearchTimeout.current = null
    }
    fileAnswer.current = null
    setIsSearching(false)
    setFileResults(files => (files.length > 0 ? [] : files))
  }, [])

  /** No search waits or runs any more, and no answer is kept. */
  const dropSearches = React.useCallback(() => {
    fileSearch.current++
    if (searchTimeout.current) {
      clearTimeout(searchTimeout.current)
      searchTimeout.current = null
    }
    setSearched(NOTHING_FOUND)
    dropFiles()
  }, [dropFiles])

  const close = React.useCallback(() => {
    setIsOpen(false)
    setFilter('')
    setCommittedFilter('')
    setAtStart(-1)
    // Stale results are not shown on the next open
    dropSearches()
  }, [dropSearches])

  const handleInputChange = React.useCallback((value: string, cursorPosition: number) => {
    // Store current state for handleSelect
    currentInputRef.current = { value, cursorPosition }

    // Spaces are allowed so users can type filenames with spaces (e.g. @app availability.md).
    // The menu auto-closes when a space produces no matches (Slack-style behavior).
    const textBeforeCursor = value.slice(0, cursorPosition)
    const trigger = mentionTrigger(textBeforeCursor)
    if (!trigger) {
      close()
      return
    }

    const filterText = trigger.query
    /** What each search found for this query; undefined while its answer is awaited. */
    let files: number | undefined = basePath ? undefined : 0
    const found = new Map(searches.map(({ of }) => [of, undefined as number | undefined]))
    /** A query with a space that finds nothing anywhere ends the mention. */
    const ended = () => {
      if (files !== 0 || [...found.values()].some(count => count !== 0) || !filterText.includes(' ')) return false
      close()
      return true
    }
    /** The answer's files that fit. */
    const showFiles = (answer: FileAnswer) => {
      const fitting = fileItems(answer.files, filterText)
      files = fitting.length
      if (ended()) return false
      setFileResults(fitting)
      setCommittedFilter(filterText)
      return true
    }

    setAtStart(trigger.start)
    setFilter(filterText)

    if (fileSearchTimeout.current) {
      clearTimeout(fileSearchTimeout.current)
      fileSearchTimeout.current = null
    }
    const search = ++fileSearch.current
    if (searches.length > 0) {
      // Of what is shown from before, words that follow a space leave only what they fit: Enter sends the message then
      if (filterText.includes(' ')) setSearched(shown => ({ specs: narrowed(shown.specs, filterText), map: narrowed(shown.map, filterText) }))
      if (searchTimeout.current) clearTimeout(searchTimeout.current)
      searchTimeout.current = setTimeout(() => {
        for (const { of, find } of searches) {
          void find(filterText).catch((): MentionItem[] => []).then(items => {
            if (search !== fileSearch.current) return
            found.set(of, items.length)
            if (ended()) return
            setSearched(shown => ({ ...shown, [of]: items }))
            setCommittedFilter(filterText)
          })
        }
      }, filterText ? 150 : 0)
    }
    if (basePath && filterText.length >= 1) {
      if (fileAnswer.current && answersFor(fileAnswer.current, filterText)) {
        setIsSearching(false)
        if (!showFiles(fileAnswer.current)) return
      } else {
        setIsSearching(true)
        fileSearchTimeout.current = setTimeout(async () => {
          let found: FileSearchResult[] = []
          try {
            found = await window.electronAPI.searchFiles(basePath, filterText)
          } catch (err) {
            window.electronAPI.debugLog('[mention] searchFiles error:', String(err))
          }
          if (search !== fileSearch.current) return
          setIsSearching(false)
          fileAnswer.current = { query: filterText, files: found }
          showFiles(fileAnswer.current)
        }, 150)
      }
    } else {
      dropFiles()
      if (searches.length === 0 || !filterText) setCommittedFilter(filterText)
    }

    if (inputRef.current) {
      setPosition(inlineMenuPosition(inputRef.current, textBeforeCursor))
    }

    setIsOpen(true)
  }, [inputRef, basePath, searches, close, dropFiles])

  const handleSelect = React.useCallback((item: MentionItem): { value: string; cursorPosition: number } => {
    let result = ''
    let newCursorPosition = 0

    if (atStart >= 0) {
      const { value: currentValue, cursorPosition } = currentInputRef.current
      const before = currentValue.slice(0, atStart)
      const after = currentValue.slice(cursorPosition)

      const buildMentionText = (kind: MentionItemType, value: string): string =>
        mentionTextFor({ type: kind, id: value })

      // Build the mention text based on type using bracket syntax.
      // Skills use fully-qualified names (workspaceId:slug) because the SDK's
      // Skill tool requires this format to resolve workspace-scoped skills.
      let mentionText: string
      if (item.found) {
        // Its own name: a person reads it, and the agent knows it from the work item or the spec
        mentionText = `${item.found.text} `
      } else if (item.offer) {
        // As the person would have typed it: the chat finds it in the map by these words
        mentionText = `${item.offer.says} `
      } else if (item.type === 'skill') {
        // Plugin name depends on which tier the skill came from:
        //   workspace → workspaceId, project/global → ".agents"
        const pluginName = item.skill?.source === 'workspace' ? workspaceId : AGENTS_PLUGIN_NAME
        const qualifiedName = pluginName ? `${pluginName}:${item.id}` : item.id
        mentionText = buildMentionText('skill', qualifiedName)
      } else if (item.type === 'source') {
        mentionText = buildMentionText('source', item.id)
      } else if (item.type === 'file') {
        // Use relative path for file mentions
        mentionText = buildMentionText('file', item.file?.relativePath || item.id)
      } else if (item.type === 'folder') {
        mentionText = buildMentionText('folder', item.file?.relativePath || item.id)
      } else {
        mentionText = buildMentionText('skill', item.id)
      }

      result = before + mentionText + after
      newCursorPosition = before.length + mentionText.length
    }

    onSelect(item)
    setIsOpen(false)
    setCommittedFilter('')
    dropSearches()

    return { value: result, cursorPosition: newCursorPosition }
  }, [onSelect, atStart, workspaceId, dropSearches])

  const hasResults = React.useMemo(() => filterSections(sections, committedFilter).length > 0, [sections, committedFilter])

  return {
    isOpen,
    filter: committedFilter,
    position,
    sections,
    isSearching,
    hasResults,
    handleInputChange,
    close,
    handleSelect,
  }
}
