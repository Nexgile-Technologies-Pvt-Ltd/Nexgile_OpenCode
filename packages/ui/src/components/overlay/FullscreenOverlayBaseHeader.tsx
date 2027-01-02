/**
 * FullscreenOverlayBaseHeader - Header component for fullscreen overlays
 *
 * A title bar from structured props: the kind's icon in a tinted tile, the title (the file, else
 * the title, else the kind) with the kind and subtitle under it, actions and Close (Esc) on the right.
 * The file path title has a dual-trigger menu:
 * - Left-click → Radix DropdownMenu with "Open" / "Reveal in {file manager}"
 * - Right-click → Radix ContextMenu with the same items
 *
 * Both menus share one internal items array, just wrapped differently.
 * onOpenFileExternal and onRevealInFinder come from PlatformContext — no per-overlay callbacks.
 */

import { useState, useCallback, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import * as ContextMenu from '@radix-ui/react-context-menu'
import { Check, ChevronDown, Copy, ExternalLink, FolderOpen, X, type LucideIcon } from 'lucide-react'
import { isStoredAttachment, personFileName } from '@nexgile/core/utils'
import type { PreviewBadgeVariant } from '../ui/PreviewHeader'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '../ui/StyledDropdown'
import { usePlatform } from '../../context/PlatformContext'
import { cn } from '../../lib/utils'
import { copyAnswer } from '../../lib/copy-answer'

/** Structured type badge — tool/format indicator (e.g. "Read", "Image", "Bash") */
export interface OverlayTypeBadge {
  icon: LucideIcon
  label: string
  variant?: PreviewBadgeVariant
}

export interface FullscreenOverlayBaseHeaderProps {
  /** Close handler — shows X button in header */
  onClose: () => void
  /** Type badge — tool/format indicator */
  typeBadge?: OverlayTypeBadge
  /** File path — shows dual-trigger menu badge with "Open" + "Reveal in {file manager}" */
  filePath?: string
  /** Title — displayed as a badge. Fallback when no file path. */
  title?: string
  /** Click handler for the title badge */
  onTitleClick?: () => void
  /** Subtitle — extra info badge (e.g. "Lines 1-50 of 200") */
  subtitle?: string
  /** Right-side actions (e.g. diff controls) */
  headerActions?: ReactNode
  /** When provided, renders a built-in copy button (matching close button style) */
  copyContent?: string
}

/**
 * Truncates a file path to show just the filename for display in the badge.
 * Full path is available via tooltip.
 */
function displayPath(filePath: string): string {
  // A file sent with a message has only its name: the folder and the id in front are the app's own
  if (isStoredAttachment(filePath)) return personFileName(filePath)
  const parts = filePath.split('/')
  const name = parts.pop() || filePath
  // Show parent dir + filename if available (e.g. "src/App.tsx")
  if (parts.length > 0) {
    const parent = parts.pop()
    return `${parent}/${name}`
  }
  return name
}

/** The overlay's title: one line, truncated */
const TITLE_CLASS = 'truncate font-sans text-[0.875rem] font-semibold leading-5 text-foreground'

// ============================================================================
// Shared context menu styling — matches StyledDropdown's popover-styled look
// ============================================================================

const contextMenuContentClasses = cn(
  'popover-styled motion-popover z-dropdown min-w-40 overflow-hidden p-1',
  'w-fit font-sans whitespace-nowrap flex flex-col'
)

const contextMenuItemClasses = cn(
  'relative flex min-h-row-menu cursor-default items-center gap-2 rounded-md px-2 pr-3 text-label outline-hidden select-none',
  'hover:bg-fill-hover focus:bg-fill-hover',
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&>svg:not([class*='text-'])]:text-secondary"
)

// ============================================================================
// FilePathBadge — badge with dual-trigger menu (dropdown + context menu)
// ============================================================================

interface FilePathBadgeProps {
  filePath: string
}

/**
 * FilePathBadge - Badge that opens a menu on both left-click and right-click.
 *
 * Implementation: Wraps a Radix DropdownMenu (left-click trigger) inside a
 * Radix ContextMenu (right-click trigger). Both render the same menu items.
 * Uses onOpenFileExternal (not onOpenFile) from PlatformContext — when already
 * viewing a file in an overlay, "Open" should launch the system editor directly,
 * not re-trigger the in-app preview interceptor.
 */
function FilePathBadge({ filePath }: FilePathBadgeProps) {
  const { t } = useTranslation()
  const { onOpenFileExternal, onRevealInFinder, fileManagerName, openFileLabel = 'Open', ...platform } = usePlatform()
  const revealLabel = platform.revealLabel ?? t('preview.file.revealIn', { manager: fileManagerName || 'Finder' })

  const handleOpen = useCallback(() => {
    onOpenFileExternal?.(filePath)
  }, [onOpenFileExternal, filePath])

  const handleReveal = useCallback(() => {
    onRevealInFinder?.(filePath)
  }, [onRevealInFinder, filePath])

  // Shared menu items — same content rendered by both dropdown and context menu
  const hasMenuItems = !!onOpenFileExternal || !!onRevealInFinder

  const dropdownItems = (
    <>
      {onOpenFileExternal && (
        <StyledDropdownMenuItem onSelect={handleOpen}>
          <ExternalLink />
          {openFileLabel}
        </StyledDropdownMenuItem>
      )}
      {onRevealInFinder && (
        <StyledDropdownMenuItem onSelect={handleReveal}>
          <FolderOpen />
          {revealLabel}
        </StyledDropdownMenuItem>
      )}
    </>
  )

  const contextItems = (
    <>
      {onOpenFileExternal && (
        <ContextMenu.Item className={contextMenuItemClasses} onSelect={handleOpen}>
          <ExternalLink />
          {openFileLabel}
        </ContextMenu.Item>
      )}
      {onRevealInFinder && (
        <ContextMenu.Item className={contextMenuItemClasses} onSelect={handleReveal}>
          <FolderOpen />
          {revealLabel}
        </ContextMenu.Item>
      )}
    </>
  )

  const display = displayPath(filePath)

  // If no menu items available (e.g. web viewer), just show a static badge
  if (!hasMenuItems) {
    return <span className={TITLE_CLASS} title={filePath}>{display}</span>
  }

  // Wrap: ContextMenu (right-click) wraps DropdownMenu (left-click) wraps the badge
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {/* Badge that responds to left-click (dropdown) and right-click (context menu) */}
            <button
              className={cn(
                '-mx-1.5 flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md px-1.5',
                'hover:bg-fill-hover focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              )}
              title={filePath}
            >
              <span className={TITLE_CLASS}>{display}</span>
              <ChevronDown className="size-3.5 shrink-0 text-tertiary" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent sideOffset={6} align="center" style={{ zIndex: 'var(--z-floating-menu, 400)' }}>
            {dropdownItems}
          </StyledDropdownMenuContent>
        </DropdownMenu>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={contextMenuContentClasses}>
          {contextItems}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

// ============================================================================
// FullscreenOverlayBaseHeader
// ============================================================================

export function FullscreenOverlayBaseHeader({
  onClose,
  typeBadge,
  filePath,
  title,
  onTitleClick,
  subtitle,
  headerActions,
  copyContent,
}: FullscreenOverlayBaseHeaderProps) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const handleCopy = useCallback(async (event: MouseEvent<HTMLButtonElement>) => {
    if (!copyContent) return
    try {
      await copyAnswer(copyContent, event.currentTarget.closest('[role="dialog"]'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch (err) {
      console.error('Failed to copy:', err)
    }
  }, [copyContent])

  const Icon = typeBadge?.icon
  // The title line: the file, else the title, else the kind of view
  const heading = filePath
    ? <FilePathBadge filePath={filePath} />
    : title
      ? onTitleClick
        ? (
          <button type="button" onClick={onTitleClick} className="-mx-1.5 min-w-0 max-w-full rounded-md px-1.5 text-left hover:bg-fill-hover" title={title}>
            <span className={cn(TITLE_CLASS, 'block')}>{title}</span>
          </button>
        )
        : <span className={TITLE_CLASS} title={title}>{title}</span>
      : typeBadge ? <span className={TITLE_CLASS}>{typeBadge.label}</span> : null
  // Under it: the kind of view (when the title is something else) and the subtitle
  const kind = typeBadge && (filePath || title) ? typeBadge.label : null

  return (
    <div
      className="@container/overlay-header flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-foreground/[0.07] bg-background py-2 pl-4 pr-3"
      style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
    >
      {Icon && (
        <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-tint text-accent">
          <Icon className="size-4" aria-hidden="true" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col justify-center">
        <div className="flex min-w-0 items-center">{heading}</div>
        {(kind || subtitle) && (
          <div className="flex min-w-0 items-center gap-1.5 text-[0.75rem] leading-4 text-tertiary">
            {kind && <span className="shrink-0">{kind}</span>}
            {kind && subtitle && <span aria-hidden="true">·</span>}
            {subtitle && <span className="truncate">{subtitle}</span>}
          </div>
        )}
      </div>
      <div className="flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-1.5 empty:hidden @max-[760px]/overlay-header:order-last @max-[760px]/overlay-header:w-full @max-[760px]/overlay-header:justify-start">
        {copyContent != null && (
          <button
            type="button"
            onClick={handleCopy}
            className={cn(
              'flex size-8 items-center justify-center rounded-md text-secondary transition-colors hover:bg-fill-hover hover:text-foreground',
              'focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
              copied && 'text-success hover:text-success',
            )}
            title={copied ? t('common.copied') : t('common.copyAll')}
            aria-label={copied ? t('common.copied') : t('common.copyAll')}
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          </button>
        )}
        {headerActions}
      </div>
      {(copyContent != null || headerActions) && <div className="h-5 w-px shrink-0 bg-foreground/10 @max-[760px]/overlay-header:hidden" aria-hidden="true" />}
      <button
        type="button"
        onClick={onClose}
        className={cn(
          'ml-auto inline-flex h-8 shrink-0 cursor-pointer items-center gap-2 rounded-md pl-2 pr-1.5 text-secondary transition-colors',
          'hover:bg-fill-hover hover:text-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        )}
        title={t('common.closeEsc')}
      >
        {/* The name is what the button shows: somebody who speaks to the computer says "Close" or "Esc" */}
        <span className="sr-only">{t('common.close')} </span>
        <kbd className="pointer-coarse:hidden rounded border border-foreground/15 px-1 font-sans text-[0.6875rem] font-medium leading-4 text-tertiary">{t('preview.file.esc')}</kbd>
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
