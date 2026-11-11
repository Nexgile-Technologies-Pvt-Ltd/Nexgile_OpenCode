import * as React from 'react'
import { useTranslation } from "react-i18next"
import { Command as CommandPrimitive } from 'cmdk'
import { ArrowRightLeft, Bot, Brain, CalendarClock, Check, Compass, Download, FilePlus2, FileSearch, FileText, Gauge, Layers, MessageCircleQuestion, Minimize2, Puzzle, Rocket, Shapes, ShieldCheck, Sparkles, SquareSlash, Target, WandSparkles, Workflow } from 'lucide-react'
import { matchModesForSlash } from '@nexgile/shared/modes'
import { Icon_Folder } from '@nexgile/ui'
import { cn } from '@/lib/utils'
import { fuzzyMatch } from '@/lib/fuzzy-match'
import {
  INLINE_MENU_FOOTER,
  INLINE_MENU_ITEM,
  INLINE_MENU_LIST,
  INLINE_MENU_ORIGIN,
  INLINE_MENU_SEPARATOR,
  INLINE_MENU_SURFACE,
} from './inline-menu-styles'
import { Kbd, KbdGroup } from './kbd'
import { DEFAULT_PERMISSION_MODES, PERMISSION_MODE_CONFIG, PERMISSION_MODE_ORDER, isPermissionMode, type PermissionMode } from '@nexgile/shared/agent/modes'
import { permissionLevelLabelKey } from '../../lib/permission-labels'
import { EDITOR_SLASH_COMMANDS, PROMPT_SLASH_COMMANDS, SUBAGENT_COMMANDS, isCommandNameSteeringCannotTake, type EditorCommandId, type PromptCommandId } from '@nexgile/shared/slash-commands'
import type { SlashInvocation } from '@nexgile/shared/plugins/types'
import { mcpPromptArgumentHint, mcpPromptCommandName } from '@nexgile/shared/slash-commands/mcp-prompts'
import type { McpPromptGroup } from '@nexgile/shared/protocol'

// ============================================================================
// Types
// ============================================================================

/** `agent:<id>` selects a custom agent (E9-7: `/agent-name` commands). */
export type AgentSlashCommandId = `agent:${string}`

/**
 * Commands that type their `/name ` into the composer for the user to finish and send (E8-6):
 * skills (`/skill-name`), plugin commands (`/plugin:command`), steering files (`/steering-name`)
 * and sub-agent commands (`/context-gatherer`). The server runs them when the message is sent.
 */
export type TypedSlashCommandId = `skill:${string}` | `command:${string}` | `steering:${string}` | `subagent:${string}`

/** Editor commands (MSH-09): `/btw`, `/context`… type `/name ` and are caught by the composer on send */
export type EditorSlashCommandId = `editor:${EditorCommandId}`

/** Prompt commands (MSH-08): `/init`, `/review`… type `/name `; the server builds their prompt on send */
export type PromptSlashCommandId = `prompt:${PromptCommandId}`

/** Command files (`file:<name>`) and MCP prompts (`mcp:<source>:<prompt>`), MSH-10: type `/name ` for arguments */
export type CustomSlashCommandId = `file:${string}` | `mcp:${string}`

/** `mode:<slug>` switches the session's mode (MSH-04: `/slug` commands) */
export type ModeSlashCommandId = `mode:${string}`

export type SlashCommandId = PermissionMode | 'compact' | 'workflow-run' | 'schedule' | AgentSlashCommandId | ModeSlashCommandId | TypedSlashCommandId | EditorSlashCommandId | PromptSlashCommandId | CustomSlashCommandId

/** The agent id of an `agent:<id>` command, or null for other commands. */
export function agentIdFromSlashCommand(commandId: SlashCommandId): string | null {
  return commandId.startsWith('agent:') ? commandId.slice('agent:'.length) : null
}

/** The mode slug of a `mode:<slug>` command, or null for other commands. */
export function modeSlugFromSlashCommand(commandId: SlashCommandId): string | null {
  return commandId.startsWith('mode:') ? commandId.slice('mode:'.length) : null
}

/** A mode offered in the `/` menu as `/slug` (MSH-04). */
export interface SlashModeItem {
  slug: string
  name: string
  description?: string
}

/** A steering file offered in the `/` menu. */
export interface SlashSteeringItem {
  name: string
  description?: string
}

/** An agent offered in the `/` menu. */
export interface SlashAgentItem {
  id: string
  name: string
  description?: string
  icon?: string
}

/** Union type for all item types in the slash menu */
export type SlashItemType = 'command' | 'folder'

export interface SlashCommand {
  id: SlashCommandId
  label: string
  description: string
  icon: React.ReactNode
  shortcut?: string
  /** Optional color for the command (hex color string) */
  color?: string
  /** Text that replaces the typed `/…` in the input (the command is then completed and sent by the user). */
  insertText?: string
  /** Secondary text shown after the label (e.g. an agent's `/id`) */
  hint?: string
  /** What the typed filter matches besides the label and description (default: the id) */
  match?: string
  /** Show the description on a second line (editor commands, MSH-09) */
  showDescriptionLine?: boolean
  /** Listed for information only (a command file that is not used, MSH-10): cannot be chosen */
  disabled?: boolean
}

/** Folder item for the slash menu */
export interface SlashFolderItem {
  id: string
  type: 'folder'
  label: string
  description: string
  path: string
}

/** Section with header for the inline slash menu */
export interface SlashSection {
  id: string
  label: string
  items: (SlashCommand | SlashFolderItem)[]
  /** The items matching a typed filter, best first (default: substring match in list order) */
  filterItems?: (filter: string) => (SlashCommand | SlashFolderItem)[]
}

export interface CommandGroup {
  id: string
  commands: SlashCommand[]
}

// ============================================================================
// Permission Mode Icon Component
// ============================================================================

interface PermissionModeIconProps {
  mode: PermissionMode
  className?: string
}

export function PermissionModeIcon({ mode, className }: PermissionModeIconProps) {
  const config = PERMISSION_MODE_CONFIG[mode] ?? PERMISSION_MODE_CONFIG.ask
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={config.svgPath} />
    </svg>
  )
}

// ============================================================================
// Default Commands
// ============================================================================

// Icon size constant (16px menu icons, spec §7.10)
const MENU_ICON_SIZE = 'size-4'

// Permission mode commands from centralized config, one per mode
const PERMISSION_MODE_COMMANDS = new Map<PermissionMode, SlashCommand>(PERMISSION_MODE_ORDER.map(mode => {
  const config = PERMISSION_MODE_CONFIG[mode] ?? PERMISSION_MODE_CONFIG.ask
  return [mode, {
    id: mode,
    label: config.displayName,
    description: config.description,
    icon: <PermissionModeIcon mode={mode} className={MENU_ICON_SIZE} />,
  }]
}))

/** Commands for the modes a picker offers (see `useAvailablePermissionModes`), in the given order. */
export function permissionModeCommandsFor(modes: readonly PermissionMode[]): SlashCommand[] {
  return modes.flatMap(mode => PERMISSION_MODE_COMMANDS.get(mode) ?? [])
}

const permissionModeCommands = permissionModeCommandsFor(DEFAULT_PERMISSION_MODES)

const compactCommand: SlashCommand = {
  id: 'compact',
  label: 'Compact Context',
  description: 'Summarize conversation context to free up token budget',
  match: 'compact',
  icon: <Minimize2 className={MENU_ICON_SIZE} />,
}

export const DEFAULT_SLASH_COMMANDS: SlashCommand[] = [
  ...permissionModeCommands,
  compactCommand,
]

export const DEFAULT_SLASH_COMMAND_GROUPS: CommandGroup[] = [
  { id: 'modes', commands: permissionModeCommands },
]

// ============================================================================
// Shared Styles (floating menu material: inline-menu-styles.ts)
// ============================================================================

const MENU_CONTAINER_STYLE = cn(INLINE_MENU_SURFACE, 'min-w-[200px]')
const MENU_LIST_STYLE = INLINE_MENU_LIST
const MENU_ITEM_STYLE = INLINE_MENU_ITEM

// The inline `/` menu's own look (the @, # and permission menus keep the shared material above):
// every row an icon tile, the name with its hint, and the description on a second line.
const SLASH_MENU_WIDTH = 384
const SLASH_LIST_STYLE = 'max-h-[min(400px,55vh)] overflow-y-auto overscroll-contain px-1.5 pb-1.5'
const SLASH_ROW_STYLE =
  'group flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2 py-1 text-label text-foreground scroll-mt-9 scroll-mb-1.5'
const SLASH_ROW_SELECTED = 'bg-fill-hover'
const SLASH_ICON_TILE =
  'flex size-7 shrink-0 items-center justify-center rounded-md bg-fill-hover text-secondary group-data-[selected=true]:bg-accent-tint group-data-[selected=true]:text-accent'
/** Stays at the top of the list while its items scroll under it; a short fade below hides the edge of a row going under it */
const SLASH_SECTION_HEADER =
  'sticky top-0 z-10 -mx-1.5 bg-[var(--surface-floating)] px-3.5 pt-2.5 pb-1 text-label-sm font-semibold text-tertiary select-none ' +
  "after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-1.5 after:content-[''] after:bg-[linear-gradient(to_bottom,var(--surface-floating),transparent)]"

/** Argument and command hints (`<question>`, `[a|b]`, `/schedule`) are set in the code face; a plain name (a mode's "Plan") as text */
function isCodeHint(hint: string): boolean {
  return /^\/|[<[|]/.test(hint)
}

/** Name (with its hint) over a one-line description, for one row of the inline `/` menu */
function SlashRowText({ label, hint, description }: { label: string; hint?: string; description?: string | null }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="max-w-full shrink-0 truncate font-medium">{label}</span>
        {hint && (
          <span className={cn('min-w-0 truncate text-tertiary', isCodeHint(hint) && 'font-mono text-[12px] leading-4')}>{hint}</span>
        )}
      </div>
      {description && <div className="mt-px truncate text-[12px] leading-4 text-tertiary">{description}</div>}
    </div>
  )
}

/** A command row of the inline `/` menu */
function SlashCommandRowContent({ command, isActive }: { command: SlashCommand; isActive: boolean }) {
  const { t } = useTranslation()
  const isMode = isPermissionMode(command.id)
  // COW-05: a permission level is shown by its full name (Explore, Ask to Edit, Guarded, Execute)
  const label = isMode ? t(permissionLevelLabelKey(command.id), command.label) : command.label
  const description = isMode && Object.hasOwn(MODE_DESCRIPTION_KEYS, command.id)
    ? t(MODE_DESCRIPTION_KEYS[command.id as PermissionMode])
    : command.description
  return (
    <>
      <span className={SLASH_ICON_TILE}>{command.icon}</span>
      <SlashRowText label={label} hint={command.hint} description={description} />
      {isActive && <Check className="size-4 shrink-0 text-accent" aria-hidden="true" />}
    </>
  )
}

/** Short per-mode descriptions (literal keys keep the i18n coverage check effective). */
const MODE_DESCRIPTION_KEYS: Record<PermissionMode, string> = {
  safe: 'mode.exploreDesc',
  ask: 'mode.askDesc',
  guarded: 'mode.guardedDesc',
  'allow-all': 'mode.executeDesc',
}

// ============================================================================
// Shared: Filter utilities
// ============================================================================

function filterCommands(commands: SlashCommand[], filter: string): SlashCommand[] {
  return filter ? rankSlashItems(commands, filter) : commands
}

/** Check if an item is a folder */
function isFolder(item: SlashCommand | SlashFolderItem): item is SlashFolderItem {
  return 'type' in item && item.type === 'folder'
}

/** The name a typed `/name` is compared with: the first word of `match`, else the label, without its `/` */
function itemName(item: SlashCommand | SlashFolderItem): string {
  const name = !isFolder(item) && item.match ? item.match.split(/\s+/)[0]! : item.label
  return name.replace(/^\//, '')
}

/**
 * What the typed filter is matched against: a command's name (`match`), as the Coding Agent
 * matches on the name only; without one, its label and id; a folder's name and path.
 */
function itemTexts(item: SlashCommand | SlashFolderItem): string[] {
  if (isFolder(item)) return [item.label, item.path]
  return item.match ? [item.match] : [item.label, item.id]
}

/**
 * A section's items matching `filter` (MSH-18, the Coding Agent's fzf search): characters in order,
 * best fuzzy score first; a name typed in full comes before everything, then one that differs from
 * it only in case (the reference's `exactFirst`); equal ones keep the list order.
 */
export function rankSlashItems<T extends SlashCommand | SlashFolderItem>(items: readonly T[], filter: string): T[] {
  const lower = filter.toLowerCase()
  return items
    .map((item, index) => {
      const name = itemName(item)
      const exact = name === filter ? 0 : name.toLowerCase() === lower ? 1 : 2
      let score = -Infinity
      for (const text of itemTexts(item)) {
        const match = fuzzyMatch(filter, text)
        if (match && match.score > score) score = match.score
      }
      return { item, index, exact, score }
    })
    .filter(entry => entry.exact < 2 || entry.score > -Infinity)
    .sort((a, b) => a.exact - b.exact || b.score - a.score || a.index - b.index)
    .map(entry => entry.item)
}

/**
 * Filter sections by a typed `/name`, keeping sections grouped (MSH-18). A section holding the
 * name typed in full moves to the top, so Enter runs exactly that command.
 */
export function filterSections(sections: SlashSection[], filter: string): SlashSection[] {
  if (!filter) return sections
  const lower = filter.toLowerCase()
  const filtered = sections
    .map(section => ({
      ...section,
      items: section.filterItems ? section.filterItems(filter) : rankSlashItems(section.items, filter),
    }))
    .filter(section => section.items.length > 0)
  const exact = filtered.findIndex(section => section.items.some(item => itemName(item).toLowerCase() === lower))
  if (exact > 0) filtered.unshift(...filtered.splice(exact, 1))
  return filtered
}

/** Flatten sections into a single array of items */
function flattenSections(sections: SlashSection[]): (SlashCommand | SlashFolderItem)[] {
  return sections.flatMap(section => section.items)
}

// ============================================================================
// Shared: Command Item Content
// ============================================================================

function CommandItemContent({ command, isActive, showDescription = false }: { command: SlashCommand; isActive: boolean; showDescription?: boolean }) {
  const { t } = useTranslation()
  const isMode = isPermissionMode(command.id)
  // COW-05: a permission level is shown by its full name (Explore, Ask to Edit, Guarded, Execute)
  const label = isMode ? t(permissionLevelLabelKey(command.id), command.label) : command.label
  const description = showDescription && isMode && Object.hasOwn(MODE_DESCRIPTION_KEYS, command.id)
    ? t(MODE_DESCRIPTION_KEYS[command.id as PermissionMode])
    : null
  if (command.showDescriptionLine && command.description) {
    return (
      <>
        <div className="shrink-0 self-start pt-0.5 text-secondary">{command.icon}</div>
        <div className="flex-1 min-w-0" title={[`${label}${command.hint ? ` ${command.hint}` : ''}`, command.description].join('\n')}>
          <div className="truncate">
            {label}
            {command.hint && <span className="text-tertiary ml-1.5">{command.hint}</span>}
          </div>
          <div className="truncate text-[11px] leading-4 text-tertiary">{command.description}</div>
        </div>
      </>
    )
  }
  return (
    <>
      <div className="shrink-0 text-secondary">{command.icon}</div>
      <div className="flex-1 min-w-0 truncate">
        {label}
        {description && <span className="text-tertiary"> — {description}</span>}
        {!description && command.hint && <span className="text-tertiary ml-1.5">{command.hint}</span>}
      </div>
      {isActive && (
        <Check className="size-4 shrink-0 text-secondary" aria-hidden="true" />
      )}
    </>
  )
}

// ============================================================================
// SlashCommandMenu Component (Button-triggered popup)
// ============================================================================

export interface SlashCommandMenuProps {
  /** Flat list of commands (use this OR commandGroups, not both) */
  commands?: SlashCommand[]
  /** Grouped commands with separators between groups */
  commandGroups?: CommandGroup[]
  activeCommands?: SlashCommandId[]
  onSelect: (commandId: SlashCommandId) => void
  showFilter?: boolean
  filterPlaceholder?: string
  className?: string
  /** Render without its own floating material (the host popover already draws it) */
  bare?: boolean
  /** Show each mode's one-line description after its name */
  showDescriptions?: boolean
  /** Non-interactive hint row under the list (e.g. the mode-cycling shortcut) */
  footer?: React.ReactNode
}

export function SlashCommandMenu({
  commands,
  commandGroups,
  activeCommands = [],
  onSelect,
  showFilter = false,
  filterPlaceholder,
  className,
  bare = false,
  showDescriptions = false,
  footer,
}: SlashCommandMenuProps) {
  const { t } = useTranslation()
  const effectiveFilterPlaceholder = filterPlaceholder ?? t("commands.searchCommands")
  const [filter, setFilter] = React.useState('')
  const inputRef = React.useRef<HTMLInputElement>(null)

  // If groups provided, filter within each group; otherwise use flat commands
  const filteredGroups = React.useMemo(() => {
    if (commandGroups) {
      return commandGroups.map(group => ({
        ...group,
        commands: filterCommands(group.commands, filter),
      })).filter(group => group.commands.length > 0)
    }
    return null
  }, [commandGroups, filter])

  const filteredCommands = React.useMemo(() => {
    if (commands && !commandGroups) {
      return filterCommands(commands, filter)
    }
    return null
  }, [commands, commandGroups, filter])

  // Get all commands for defaultValue calculation
  const allFilteredCommands = filteredGroups
    ? filteredGroups.flatMap(g => g.commands)
    : (filteredCommands ?? [])

  // Default to the first active command, or first command if none active
  const defaultValue = activeCommands[0] ?? allFilteredCommands[0]?.id

  React.useEffect(() => {
    // Don't auto-focus the filter on touch devices — it pulls up the virtual keyboard
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0
    if (showFilter && inputRef.current && !isTouchDevice) {
      inputRef.current.focus()
    }
  }, [showFilter])

  if (allFilteredCommands.length === 0 && !showFilter) return null

  // Render a single command item
  const renderCommandItem = (cmd: SlashCommand) => {
    const isActive = activeCommands.includes(cmd.id)
    return (
      <CommandPrimitive.Item
        key={cmd.id}
        value={cmd.id}
        onSelect={() => onSelect(cmd.id)}
        data-tutorial={`permission-mode-${cmd.id}`}
        className={cn(
          MENU_ITEM_STYLE,
          'outline-none',
          'data-[selected=true]:bg-fill-hover'
        )}
      >
        <CommandItemContent command={cmd} isActive={isActive} showDescription={showDescriptions} />
      </CommandPrimitive.Item>
    )
  }

  return (
    <CommandPrimitive
      label={effectiveFilterPlaceholder}
      className={cn(bare ? 'min-w-[220px] overflow-hidden text-foreground' : MENU_CONTAINER_STYLE, className)}
      shouldFilter={false}
      defaultValue={defaultValue}
    >
      {showFilter && (
        <div className="flex h-control-xl items-center border-b border-subtle px-3">
          <CommandPrimitive.Input
            ref={inputRef}
            value={filter}
            onValueChange={setFilter}
            placeholder={effectiveFilterPlaceholder}
            className="w-full bg-transparent text-label outline-none placeholder:text-tertiary"
          />
        </div>
      )}
      <CommandPrimitive.List className={MENU_LIST_STYLE}>
        {allFilteredCommands.length === 0 ? (
          <CommandPrimitive.Empty className="py-4 text-center text-label text-tertiary">
            No commands found
          </CommandPrimitive.Empty>
        ) : filteredGroups ? (
          // Group-based rendering with smart separators
          filteredGroups.map((group, groupIndex) => (
            <React.Fragment key={group.id}>
              {group.commands.map(renderCommandItem)}
              {/* Separator: only show if there's another group after this one */}
              {groupIndex < filteredGroups.length - 1 && (
                <div className={INLINE_MENU_SEPARATOR} />
              )}
            </React.Fragment>
          ))
        ) : (
          // Flat list rendering
          filteredCommands?.map(renderCommandItem)
        )}
      </CommandPrimitive.List>
      {footer && (
        <>
          <div className="bg-separator h-px" />
          <div className={INLINE_MENU_FOOTER}>{footer}</div>
        </>
      )}
    </CommandPrimitive>
  )
}

// ============================================================================
// InlineSlashCommand - Autocomplete that follows cursor
// ============================================================================

export interface InlineSlashCommandProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  sections: SlashSection[]
  activeCommands?: SlashCommandId[]
  onSelectCommand: (commandId: SlashCommandId) => void
  onSelectFolder: (path: string) => void
  filter?: string
  position: { x: number; y: number }
  className?: string
}

export function InlineSlashCommand({
  open,
  onOpenChange,
  sections,
  activeCommands = [],
  onSelectCommand,
  onSelectFolder,
  filter = '',
  position,
  className,
}: InlineSlashCommandProps) {
  const { t } = useTranslation()
  const menuRef = React.useRef<HTMLDivElement>(null)
  const listRef = React.useRef<HTMLDivElement>(null)
  const [selectedIndex, setSelectedIndex] = React.useState(0)
  const filteredSections = filterSections(sections, filter)
  const flatItems = flattenSections(filteredSections)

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

  // Handle item selection
  const handleSelect = React.useCallback((item: SlashCommand | SlashFolderItem) => {
    if (!isFolder(item) && item.disabled) return
    if (isFolder(item)) {
      onSelectFolder(item.path)
    } else {
      onSelectCommand(item.id)
    }
    onOpenChange(false)
  }, [onSelectCommand, onSelectFolder, onOpenChange])

  // Keyboard navigation
  // Don't attach listener when no items - allows Enter to propagate to input handler
  React.useEffect(() => {
    if (!open || flatItems.length === 0) return

    const handleKeyDown = (e: KeyboardEvent) => {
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
            handleSelect(flatItems[selectedIndex])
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
  }, [open, flatItems, selectedIndex, handleSelect, onOpenChange])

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

  // Hide if no results or not open
  if (!open || flatItems.length === 0) return null

  // Calculate bottom position from window height (menu appears above cursor)
  const bottomPosition = typeof window !== 'undefined'
    ? window.innerHeight - Math.round(position.y) + 8
    : 0
  // A fixed width, so the menu does not jump while typing; kept inside the window near its right edge
  const left = typeof window !== 'undefined'
    ? Math.max(8, Math.min(Math.round(position.x) - 10, window.innerWidth - SLASH_MENU_WIDTH - 8))
    : Math.round(position.x) - 10

  // Track current item index across all sections
  let currentItemIndex = 0

  return (
    <div
      ref={menuRef}
      data-inline-menu
      className={cn('fixed z-dropdown', MENU_CONTAINER_STYLE, INLINE_MENU_ORIGIN, className)}
      style={{ left, bottom: bottomPosition, width: SLASH_MENU_WIDTH, maxWidth: 'calc(100vw - 16px)' }}
    >
      {/* Keep the keyboard in the composer when an entry is clicked: what the user types right after picking one follows the command */}
      <div ref={listRef} className={SLASH_LIST_STYLE} role="listbox" aria-label={t('slash.menuLabel')} onMouseDown={(e) => e.preventDefault()}>
        {filteredSections.map((section) => (
          <React.Fragment key={section.id}>
            {/* Section header */}
            <div className={SLASH_SECTION_HEADER} data-slash-section={section.id}>
              {section.label}
            </div>

            {/* Section items */}
            {section.items.map((item) => {
              const itemIndex = currentItemIndex++
              const isSelected = itemIndex === selectedIndex

              if (isFolder(item)) {
                // Folder item: its name over its path
                return (
                  <div
                    key={`${section.id}-${item.id}`}
                    data-selected={isSelected}
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setSelectedIndex(itemIndex)}
                    className={cn(SLASH_ROW_STYLE, isSelected && SLASH_ROW_SELECTED)}
                  >
                    <span className={SLASH_ICON_TILE}>
                      <Icon_Folder className={MENU_ICON_SIZE} strokeWidth={1.75} />
                    </span>
                    <SlashRowText label={item.label} description={item.description} />
                  </div>
                )
              } else {
                // Command item
                const isActive = activeCommands.includes(item.id)
                return (
                  <div
                    key={item.id}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={item.disabled || undefined}
                    aria-label={item.hint ? `${item.label} ${item.hint}` : item.label}
                    title={item.description || undefined}
                    data-slash-command={item.id}
                    data-selected={isSelected}
                    onClick={() => handleSelect(item)}
                    onMouseEnter={() => setSelectedIndex(itemIndex)}
                    className={cn(
                      SLASH_ROW_STYLE,
                      isSelected && SLASH_ROW_SELECTED,
                      item.disabled && 'opacity-60 cursor-default'
                    )}
                  >
                    <SlashCommandRowContent command={item} isActive={isActive} />
                  </div>
                )
              }
            })}

          </React.Fragment>
        ))}
      </div>
      {/* Always-visible footer: the @ hint and the keys the menu answers to */}
      <div className="bg-separator h-px" />
      <div className={cn(INLINE_MENU_FOOTER, 'justify-between gap-3')}>
        <span className="min-w-0 truncate">{t('slash.menuFooter')}</span>
        <span className="flex shrink-0 items-center gap-2" aria-hidden="true">
          <KbdGroup><Kbd>↑</Kbd><Kbd>↓</Kbd></KbdGroup>
          <Kbd>↵</Kbd>
          <Kbd>esc</Kbd>
        </span>
      </div>
    </div>
  )
}

// ============================================================================
// Hook for managing inline slash command state
// ============================================================================

/** Interface for elements that can be used with useInlineSlashCommand */
export interface SlashCommandInputElement {
  getBoundingClientRect: () => DOMRect
  getCaretRect?: () => DOMRect | null
  value: string
  selectionStart: number
}

/**
 * Format path for display, shortening home directory
 */
function formatPathForDisplay(path: string, homeDir?: string): string {
  if (homeDir && path.startsWith(homeDir)) {
    return '~' + path.slice(homeDir.length)
  }
  return path
}

/**
 * Get folder name from path
 */
function getFolderName(path: string): string {
  return path.split('/').pop() || path
}

export interface UseInlineSlashCommandOptions {
  /** Ref to input element (textarea or RichTextInput handle) */
  inputRef: React.RefObject<SlashCommandInputElement | null>
  /** Permission modes to offer (defaults to Explore, Ask, Execute) */
  modes?: readonly PermissionMode[]
  onSelectCommand: (commandId: SlashCommandId) => void
  onSelectFolder: (path: string) => void
  activeCommands?: SlashCommandId[]
  recentFolders?: string[]
  homeDir?: string
  /** The workspace's "Use workflows" setting: offers "Run workflow" (/workflow-run). */
  workflowsEnabled?: boolean
  /** Custom agents offered as `/agent-id` commands (E9-7) */
  agents?: SlashAgentItem[]
  /** Skills and plugin commands offered as `/skill-name` and `/plugin:command` (E8-6) */
  invocations?: SlashInvocation[]
  /** Steering files offered as `/steering-name` (E8-6) */
  steering?: SlashSteeringItem[]
  /** Offer the sub-agent commands (`/context-gatherer`, `/general-task-execution`) */
  subagents?: boolean
  /** Offer the editor commands (`/btw`, `/context`…, MSH-09): only where a session's chat page runs them */
  editorCommands?: boolean
  /** The session's MCP prompts, by source (MSH-10) */
  mcpPrompts?: McpPromptGroup[]
  /** The session's modes, offered as `/slug` (MSH-04) */
  sessionModes?: readonly SlashModeItem[]
}

export interface UseInlineSlashCommandReturn {
  isOpen: boolean
  filter: string
  position: { x: number; y: number }
  sections: SlashSection[]
  handleInputChange: (value: string, cursorPosition: number) => void
  close: () => void
  activeCommands: SlashCommandId[]
  handleSelectCommand: (commandId: SlashCommandId) => string
  /** Where the caret belongs after the last handleSelectCommand (after the typed `/name `) */
  lastSelectCursor: () => number
  handleSelectFolder: (path: string) => string
}

/** What the inline `/` menu offers. */
export interface SlashSectionsInput {
  modes: readonly PermissionMode[]
  /** The session's modes (MSH-04), offered as `/slug` under "Modes" */
  sessionModes?: readonly SlashModeItem[]
  recentFolders: string[]
  homeDir?: string
  workflowsEnabled: boolean
  agents: SlashAgentItem[]
  invocations: SlashInvocation[]
  steering: SlashSteeringItem[]
  subagents: boolean
  editorCommands?: boolean
  mcpPrompts?: McpPromptGroup[]
}

const EDITOR_COMMAND_ICONS: Record<EditorCommandId, React.ComponentType<{ className?: string }>> = {
  btw: MessageCircleQuestion,
  context: Gauge,
  memory: Brain,
  goal: Target,
  batch: Layers,
  import: Download,
  spec: FileText,
  'migrate-to-skills': ArrowRightLeft,
}

/** The editor commands as `/` menu entries (labels and descriptions from `slash.editor.<id>.*`) */
export function editorSlashCommands(t: (key: string, options?: Record<string, unknown>) => string): SlashCommand[] {
  return EDITOR_SLASH_COMMANDS.map((command): SlashCommand => {
    const Icon = EDITOR_COMMAND_ICONS[command.id]
    return {
      id: `editor:${command.id}`,
      label: `/${command.id}`,
      description: t(`slash.editor.${command.id}.description`, { defaultValue: command.description }),
      ...(command.argumentHint ? { hint: command.argumentHint } : {}),
      match: command.id,
      icon: <Icon className={MENU_ICON_SIZE} />,
      insertText: `/${command.id} `,
      showDescriptionLine: true,
    }
  })
}

const PROMPT_COMMAND_ICONS: Record<PromptCommandId, React.ComponentType<{ className?: string }>> = {
  init: FilePlus2,
  review: FileSearch,
  'security-review': ShieldCheck,
  'create-skill': WandSparkles,
}

/** The prompt commands as `/` menu entries (descriptions from `slash.prompt.<id>.description`) */
export function promptSlashCommands(t: (key: string, options?: Record<string, unknown>) => string): SlashCommand[] {
  return PROMPT_SLASH_COMMANDS.map((command): SlashCommand => {
    const Icon = PROMPT_COMMAND_ICONS[command.id]
    return {
      id: `prompt:${command.id}`,
      label: `/${command.id}`,
      description: t(`slash.prompt.${command.id}.description`, { defaultValue: command.description }),
      ...(command.argumentHint ? { hint: command.argumentHint } : {}),
      match: command.id,
      icon: <Icon className={MENU_ICON_SIZE} />,
      insertText: `/${command.id} `,
      showDescriptionLine: true,
    }
  })
}

type Translate = (key: string, options?: Record<string, unknown>) => string

/** Where a command file comes from, for its second line */
function commandFileOrigin(item: SlashInvocation, t: Translate): string {
  const file = item.commandFile
  if (!file) return ''
  return t(`slash.commandFile.origin.${file.scope === 'global' ? 'global' : file.origin}`, { path: file.displayPath })
}

/** Why a command file is not used */
function commandFileUnusedReason(item: SlashInvocation, t: Translate): string {
  const unused = item.commandFile?.unused
  if (!unused) return ''
  switch (unused.code) {
    case 'reserved': return t('slash.commandFile.unused.reserved', { name: unused.by })
    case 'builtin': return t('slash.commandFile.unused.builtin', { name: unused.by })
    case 'shadowed': return t('slash.commandFile.unused.shadowed', { path: unused.by })
    case 'untrusted': return t('slash.commandFile.unused.untrusted')
    case 'name': return t('slash.commandFile.unused.name', { name: item.name })
    case 'tooLarge': return t('slash.commandFile.unused.tooLarge', { limit: unused.limitKb })
    case 'binary': return t('slash.commandFile.unused.binary')
  }
}

/** Command files (used ones to run, listed under Commands; unused ones with the reason) and MCP prompts by server (MSH-10) */
function customCommandSections(invocations: SlashInvocation[], mcpPrompts: McpPromptGroup[], t: Translate): { used: SlashCommand[]; unused: SlashSection | null; mcp: SlashSection[] } {
  const files = invocations.filter(item => item.kind === 'file')
  const used = files.filter(item => !item.commandFile?.unused)
  const unused = files.filter(item => item.commandFile?.unused)
  const fileItem = (item: SlashInvocation, disabled: boolean): SlashCommand => ({
    id: `file:${item.name}${disabled ? `@${item.path}` : ''}`,
    label: `/${item.name}`,
    description: disabled
      ? `${commandFileUnusedReason(item, t)} · ${commandFileOrigin(item, t)}`
      : [item.description, commandFileOrigin(item, t)].filter(Boolean).join(' · '),
    ...(item.argumentHint ? { hint: item.argumentHint } : {}),
    match: item.name,
    icon: <FileText className={MENU_ICON_SIZE} />,
    showDescriptionLine: true,
    ...(disabled ? { disabled: true } : { insertText: `/${item.name} ` }),
  })
  return {
    used: used.map(item => fileItem(item, false)),
    unused: unused.length > 0 ? { id: 'unused-commands', label: t('slash.section.unusedCommands'), items: unused.map(item => fileItem(item, true)) } : null,
    mcp: mcpPrompts.filter(group => group.prompts.length > 0).map((group): SlashSection => ({
      id: `mcp:${group.sourceSlug}`,
      // "MCP · <server>", the Coding Agent's header for a server's prompts
      label: t('slash.section.mcpServer', { server: group.sourceName }),
      items: group.prompts.map((prompt): SlashCommand => {
        const name = mcpPromptCommandName(group.sourceSlug, prompt.name)
        const hint = mcpPromptArgumentHint(prompt.arguments)
        return {
          id: `mcp:${group.sourceSlug}:${prompt.name}`,
          label: `/${name}`,
          description: prompt.description ?? prompt.title ?? t('slash.mcpPrompt.menuDescription', { server: group.sourceName }),
          ...(hint ? { hint } : {}),
          match: `${name} ${prompt.name} ${group.sourceName}`,
          icon: <Puzzle className={MENU_ICON_SIZE} />,
          insertText: `/${name} `,
          showDescriptionLine: true,
        }
      }),
    })),
  }
}

/** The chat's own UI commands listed first under Commands, in the Coding Agent's order (`/btw`, `/context`) */
const LEADING_EDITOR_COMMANDS: readonly string[] = ['btw', 'context']
/** Listed last under "More commands", as the Coding Agent lists `/memory` */
const TRAILING_EDITOR_COMMANDS: readonly string[] = ['memory']

/**
 * The inline `/` menu's sections (MSH-18), in the Coding Agent's order: Commands (the chat's own
 * `/btw`, `/context` and `/compact`, then the other built-in commands, command files, skills and
 * plugin commands), Modes, More commands (`/memory`) and each MCP server's prompts; then the
 * sections only this app has: Permissions, Agents, Sub-agents, Steering, unused command files and
 * recent folders. Empty sections are left out. Exported for tests.
 */
export function buildSlashSections(
  { modes, sessionModes = [], recentFolders, homeDir, workflowsEnabled, agents, invocations, steering: allSteering, subagents, editorCommands = false, mcpPrompts = [] }: SlashSectionsInput,
  t: (key: string, options?: Record<string, unknown>) => string,
): SlashSection[] {
  const result: SlashSection[] = []
  // A steering file named like an editor or prompt command (`/btw`, `/review`…) never replaces it (MSH-08/09)
  // …and a command file of the same name takes it too (MSH-10)
  const commandFileNames = new Set(invocations.filter(item => item.kind === 'file' && !item.commandFile?.unused).map(item => item.name.toLowerCase()))
  const steering = allSteering.filter(file => !isCommandNameSteeringCannotTake(file.name) && !commandFileNames.has(file.name.toLowerCase()))
  const custom = customCommandSections(invocations, mcpPrompts, t)

  // Commands. "Run workflow" types `/workflow-run ` for the user to name the workflow
  // and its key="value" params; the server starts the run when the message is sent.
  const workflowRunCommand: SlashCommand = {
    id: 'workflow-run',
    label: t('workflows.runCommand'),
    description: t('workflows.runCommandDesc'),
    match: 'workflow-run',
    icon: <Workflow className={MENU_ICON_SIZE} />,
    insertText: '/workflow-run ',
  }
  // "/schedule" (COW-02) types `/schedule ` for an optional schedule and task; sending it opens
  // the new scheduled task form filled from the text and the conversation (nothing goes to the agent).
  const scheduleCommand: SlashCommand = {
    id: 'schedule',
    label: t('slash.schedule.label'),
    description: t('slash.schedule.description'),
    hint: '/schedule',
    match: 'schedule',
    icon: <CalendarClock className={MENU_ICON_SIZE} />,
    insertText: '/schedule ',
  }
  const editor = editorCommands ? editorSlashCommands(t) : []
  const editorNamed = (names: readonly string[]) => names.flatMap(name => editor.filter(item => item.id === `editor:${name}`))
  // Skills (KR-48) and plugin commands (CW-31): `/name` rows, typed as `/name ` for the user to add arguments
  const invocationItem = (item: SlashInvocation, icon: React.ReactNode, idPrefix: 'skill' | 'command'): SlashCommand => ({
    id: `${idPrefix}:${item.name}`,
    label: `/${item.name}`,
    description: item.description || (item.label !== item.name ? item.label : ''),
    ...(item.argumentHint ? { hint: item.argumentHint } : {}),
    match: item.name,
    icon,
    insertText: `/${item.name} `,
    showDescriptionLine: !!(item.description || item.label !== item.name),
  })
  result.push({
    id: 'commands',
    label: t('slash.section.commands'),
    items: [
      ...editorNamed(LEADING_EDITOR_COMMANDS),
      { ...compactCommand, label: t('slash.compact.label'), description: t('slash.compact.description') },
      ...editor.filter(item => ![...LEADING_EDITOR_COMMANDS, ...TRAILING_EDITOR_COMMANDS].some(name => item.id === `editor:${name}`)),
      // A global command file can replace a prompt command (MSH-10): then only the file is listed
      ...promptSlashCommands(t).filter(item => !custom.used.some(file => file.label === item.label)),
      ...custom.used,
      ...invocations.filter(item => item.kind === 'skill' && !item.folder).map(item => invocationItem(item, <Sparkles className={MENU_ICON_SIZE} />, 'skill')),
      ...invocations.filter(item => item.kind === 'command').map(item => invocationItem(item, <Puzzle className={MENU_ICON_SIZE} />, 'command')),
      scheduleCommand,
      ...(workflowsEnabled ? [workflowRunCommand] : []),
    ],
  })

  // A subfolder's skills (SKL-06) in a group per folder, headed by the folder (`apps/web`),
  // as in the Coding Agent's `/` menu
  const skillFolders = new Map<string, SlashInvocation[]>()
  for (const item of invocations) {
    if (item.kind !== 'skill' || !item.folder) continue
    skillFolders.set(item.folder, [...(skillFolders.get(item.folder) ?? []), item])
  }
  for (const [folder, items] of skillFolders) {
    result.push({
      id: `skill-folder:${folder}`,
      label: folder,
      items: items.map(item => invocationItem(item, <Sparkles className={MENU_ICON_SIZE} />, 'skill')),
    })
  }

  // Modes (MSH-04): `/slug` switches the session's mode; typed text is matched on slug
  // and name, an exact slug first (Coding Agent `context-mentions.ts`)
  if (sessionModes.length > 0) {
    const modeItem = (mode: SlashModeItem): SlashCommand => ({
      id: `mode:${mode.slug}`,
      label: `/${mode.slug}`,
      description: mode.description ?? '',
      hint: mode.name,
      match: `${mode.slug} ${mode.name}`,
      icon: <Shapes className={MENU_ICON_SIZE} />,
      showDescriptionLine: !!mode.description,
    })
    result.push({
      id: 'session-modes',
      label: t('slash.section.modes'),
      items: sessionModes.map(modeItem),
      filterItems: filter => matchModesForSlash(sessionModes, filter).map(modeItem),
    })
  }

  // More commands: `/memory`, last so it never moves a row a bare `/` and the arrow keys reached
  const trailing = editorNamed(TRAILING_EDITOR_COMMANDS)
  if (trailing.length > 0) result.push({ id: 'more-commands', label: t('slash.section.moreCommands'), items: trailing })

  // MCP prompts, one section per server (MCP-08, as the Coding Agent lists them)
  result.push(...custom.mcp)

  // ── Only in this app (after the Coding Agent's sections) ──

  // Permissions (NAM-01: "Mode" is the agent role; permission levels are "Permissions")
  result.push({
    id: 'modes',
    label: t('slash.section.permissions'),
    items: permissionModeCommandsFor(modes),
  })

  // Agents: each custom agent is a `/agent-id` command
  if (agents.length > 0) {
    result.push({
      id: 'agents',
      label: t('agents.slashSection'),
      items: agents.map((agent): SlashCommand => ({
        id: `agent:${agent.id}`,
        label: agent.name,
        description: agent.description ?? '',
        hint: `/${agent.id}`,
        match: agent.id,
        icon: agent.icon
          ? <span className={cn(MENU_ICON_SIZE, 'inline-flex items-center justify-center text-[13px] leading-none')}>{agent.icon}</span>
          : <Bot className={MENU_ICON_SIZE} />,
      })),
    })
  }

  // Sub-agents (KR-47): Kiro's sub-agent commands hand the request to a sub-agent
  if (subagents) {
    result.push({
      id: 'subagents',
      label: t('slash.section.subagents'),
      items: SUBAGENT_COMMANDS.map((command): SlashCommand => ({
        id: `subagent:${command.id}`,
        label: t(`slash.subagent.${command.id}.name`, { defaultValue: command.name }),
        description: t(`slash.subagent.${command.id}.description`, { defaultValue: command.description }),
        hint: `/${command.id}`,
        match: command.id,
        icon: command.readOnly ? <Compass className={MENU_ICON_SIZE} /> : <Rocket className={MENU_ICON_SIZE} />,
        insertText: `/${command.id} `,
      })),
    })
  }

  // Steering files: `/name` adds the file to the turn
  if (steering.length > 0) {
    result.push({
      id: 'steering',
      label: t('slash.section.steering'),
      items: steering.map((file): SlashCommand => ({
        id: `steering:${file.name}`,
        label: file.name,
        description: file.description ?? '',
        hint: `/${file.name}`,
        match: file.name,
        icon: <SquareSlash className={MENU_ICON_SIZE} />,
        insertText: `/${file.name} `,
      })),
    })
  }

  // Command files that are not used, with the reason (MSH-10)
  if (custom.unused) result.push(custom.unused)

  // Recent folders, sorted by folder name
  if (recentFolders.length > 0) {
    const sortedFolders = [...recentFolders]
      .sort((a, b) => {
        const nameA = getFolderName(a).toLowerCase()
        const nameB = getFolderName(b).toLowerCase()
        return nameA.localeCompare(nameB)
      })

    result.push({
      id: 'folders',
      label: t('slash.section.recentFolders'),
      items: sortedFolders.map(path => ({
        id: path,
        type: 'folder' as const,
        label: getFolderName(path),
        description: formatPathForDisplay(path, homeDir),
        path,
      })),
    })
  }

  return result
}

const EMPTY_INVOCATIONS: SlashInvocation[] = []
const EMPTY_MCP_PROMPTS: McpPromptGroup[] = []
const EMPTY_STEERING: SlashSteeringItem[] = []
const EMPTY_SESSION_MODES: SlashModeItem[] = []

export function useInlineSlashCommand({
  inputRef,
  modes = DEFAULT_PERMISSION_MODES,
  onSelectCommand,
  onSelectFolder,
  activeCommands = [],
  recentFolders = [],
  homeDir,
  workflowsEnabled = false,
  agents = [],
  invocations = EMPTY_INVOCATIONS,
  steering = EMPTY_STEERING,
  subagents = true,
  editorCommands = false,
  mcpPrompts = EMPTY_MCP_PROMPTS,
  sessionModes = EMPTY_SESSION_MODES,
}: UseInlineSlashCommandOptions): UseInlineSlashCommandReturn {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = React.useState(false)
  const [filter, setFilter] = React.useState('')
  const [position, setPosition] = React.useState({ x: 0, y: 0 })
  const [slashStart, setSlashStart] = React.useState(-1)
  // Store current input state for handleSelect
  const currentInputRef = React.useRef({ value: '', cursorPosition: 0 })
  const selectCursorRef = React.useRef(0)
  // A `/name` is being typed that nothing matched yet (skills and steering load asynchronously)
  const unmatchedSlashRef = React.useRef(false)

  // Build sections from commands and folders
  const sections = React.useMemo(
    () => buildSlashSections({ modes, sessionModes, recentFolders, homeDir, workflowsEnabled, agents, invocations, steering, subagents, editorCommands, mcpPrompts }, t),
    [modes, sessionModes, recentFolders, homeDir, workflowsEnabled, agents, invocations, steering, subagents, editorCommands, mcpPrompts, t],
  )

  const handleInputChange = React.useCallback((value: string, cursorPosition: number) => {
    // Store current state for handleSelect
    currentInputRef.current = { value, cursorPosition }

    const textBeforeCursor = value.slice(0, cursorPosition)
    // `/name`, `/plugin:command`, `/name.with.dots`
    const slashMatch = textBeforeCursor.match(/(?:^|\s)\/([\w:.-]*)$/)

    // Only show menu if we have sections with items
    const hasItems = sections.some(s => s.items.length > 0)

    if (slashMatch && hasItems) {
      const filterText = slashMatch[1] || ''
      // Check if there are any filtered results before opening menu
      // This ensures Enter key works normally when no matches exist
      const filteredSections = filterSections(sections, filterText)
      const hasFilteredItems = filteredSections.some(s => s.items.length > 0)

      unmatchedSlashRef.current = !hasFilteredItems
      if (!hasFilteredItems) {
        // No results after filtering - close menu to allow normal Enter handling
        setIsOpen(false)
        setFilter('')
        setSlashStart(-1)
        return
      }

      const matchStart = textBeforeCursor.lastIndexOf('/')
      setSlashStart(matchStart)
      setFilter(filterText)

      if (inputRef.current) {
        // Try to get actual caret position from the input element
        const caretRect = inputRef.current.getCaretRect?.()

        if (caretRect && caretRect.x > 0) {
          // Use actual caret position
          setPosition({
            x: caretRect.x,
            y: caretRect.y,
          })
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
      unmatchedSlashRef.current = false
      setIsOpen(false)
      setFilter('')
      setSlashStart(-1)
    }
  }, [inputRef, sections])

  // Entries that arrive after the user typed `/name` (skills, plugin commands, steering): show them
  React.useEffect(() => {
    if (!unmatchedSlashRef.current) return
    const { value, cursorPosition } = currentInputRef.current
    handleInputChange(value, cursorPosition)
  }, [handleInputChange])

  const handleSelectCommand = React.useCallback((commandId: SlashCommandId): string => {
    // Capture values BEFORE any state changes to avoid race conditions
    let result = ''
    const insertText = sections
      .flatMap(section => section.items)
      .find((item): item is SlashCommand => !isFolder(item) && item.id === commandId)?.insertText
    if (slashStart >= 0) {
      const { value: currentValue, cursorPosition } = currentInputRef.current
      const before = currentValue.slice(0, slashStart)
      const after = currentValue.slice(cursorPosition)
      result = insertText ? before + insertText + after.trimStart() : (before + after).trim()
      selectCursorRef.current = insertText ? before.length + insertText.length : Math.min(before.length, result.length)
    } else if (insertText) {
      result = insertText
      selectCursorRef.current = insertText.length
    } else {
      selectCursorRef.current = 0
    }

    // Now safe to trigger state changes
    onSelectCommand(commandId)
    setIsOpen(false)

    return result
  }, [onSelectCommand, slashStart, sections])

  const handleSelectFolder = React.useCallback((path: string): string => {
    // Capture values BEFORE any state changes to avoid race conditions
    // Folder selection directly changes working directory, doesn't insert text
    let result = ''
    if (slashStart >= 0) {
      const { value: currentValue, cursorPosition } = currentInputRef.current
      const before = currentValue.slice(0, slashStart)
      const after = currentValue.slice(cursorPosition)
      // Just remove the /command text, no badge insertion
      result = (before + after).trim()
    }

    // Trigger working directory change
    onSelectFolder(path)
    setIsOpen(false)

    return result
  }, [onSelectFolder, slashStart])

  const close = React.useCallback(() => {
    setIsOpen(false)
    setFilter('')
    setSlashStart(-1)
  }, [])

  return {
    isOpen,
    filter,
    position,
    sections,
    handleInputChange,
    close,
    activeCommands,
    handleSelectCommand,
    lastSelectCursor: () => selectCursorRef.current,
    handleSelectFolder,
  }
}
