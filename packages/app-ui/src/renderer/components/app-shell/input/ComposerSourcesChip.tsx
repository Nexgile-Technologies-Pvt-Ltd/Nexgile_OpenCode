import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { DatabaseZap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SourceAvatar } from '@/components/ui/source-avatar'
import { SourceSelectorPopover } from '@/components/ui/SourceSelectorPopover'
import { CompactSourceSelector } from '@/components/ui/CompactSourceSelector'
import type { LoadedSource } from '../../../../shared/types'
import { FreeFormInputContextBadge } from './FreeFormInputContextBadge'
import { openDirectory } from '@/lib/directory-navigation'
import { ownComputersOfHost } from '@/host'

interface ComposerSourcesChipProps {
  /** Compact/touch layout: bottom-sheet selector instead of the anchored popover */
  compact: boolean
  sources: LoadedSource[]
  /** Optimistic enabled source slugs (owned by FreeFormInput) */
  selectedSlugs: string[]
  onToggleSlug: (slug: string) => void
  open: boolean
  setOpen: React.Dispatch<React.SetStateAction<boolean>>
  isEmptySession: boolean
  disabled: boolean
  buttonRef: React.RefObject<HTMLButtonElement>
}

/** Up to three source marks on raised tiles with a hairline, then a "+N" tile. */
function SourceStack({ sources }: { sources: LoadedSource[] }) {
  const displaySources = sources.slice(0, 3)
  const remainingCount = sources.length - 3
  return (
    <div className="-ml-0.5 flex items-center">
      {displaySources.map((source, index) => (
        <div
          key={source.config.slug}
          className={cn('relative flex size-5 items-center justify-center rounded-xs bg-raised shadow-elev-0', index > 0 && '-ml-1')}
          style={{ zIndex: index + 1 }}
        >
          <SourceAvatar source={source} size="xs" />
        </div>
      ))}
      {remainingCount > 0 && (
        <div
          className="-ml-1 flex size-5 items-center justify-center rounded-xs bg-raised text-caption text-tertiary shadow-elev-0 tabular-nums"
          style={{ zIndex: displaySources.length + 1 }}
        >
          +{remainingCount}
        </div>
      )}
    </div>
  )
}

/**
 * Sources chip in the composer toolbar (mockup "Sources 3" chip). Same labels, selectors and
 * toggling as before; desktop anchors SourceSelectorPopover, compact opens CompactSourceSelector.
 */
export function ComposerSourcesChip({
  compact,
  sources,
  selectedSlugs,
  onToggleSlug,
  open,
  setOpen,
  isEmptySession,
  disabled,
  buttonRef,
}: ComposerSourcesChipProps) {
  const { t } = useTranslation()
  const enabledSources = sources.filter(s => selectedSlugs.includes(s.config.slug))

  // CLI-7: the person's own computers, which only the web host has
  const OwnComputers = ownComputersOfHost()?.Rows
  const below = OwnComputers && <OwnComputers isTouch={compact} onLeave={() => setOpen(false)} />

  const icon = selectedSlugs.length === 0
    ? <DatabaseZap className="h-4 w-4" />
    : <SourceStack sources={enabledSources} />

  if (compact) {
    return (
      <div className="relative min-w-0 shrink">
        <FreeFormInputContextBadge
          buttonRef={buttonRef}
          icon={icon}
          label={
            selectedSlugs.length === 0
              ? t("chat.sourcesTooltip")
              : enabledSources.length === 1
                ? enabledSources[0].config.name
                : t("chat.sourcesCount", { count: enabledSources.length })
          }
          isExpanded={false}
          hasSelection={selectedSlugs.length > 0}
          showChevron={false}
          isOpen={open}
          disabled={disabled}
          onClick={() => setOpen(prev => !prev)}
          tooltip={t("chat.sourcesTooltip")}
        />
        <CompactSourceSelector
          open={open}
          onOpenChange={setOpen}
          sources={sources}
          selectedSlugs={selectedSlugs}
          onToggleSlug={onToggleSlug}
          below={below}
        />
      </div>
    )
  }

  const label = selectedSlugs.length === 0
    ? t("chat.chooseSources")
    : enabledSources.length === 1
      ? enabledSources[0].config.name
      : enabledSources.length === 2
        ? enabledSources.map(s => s.config.name).join(', ')
        : t("chat.sourcesCount", { count: enabledSources.length })

  return (
    // What is too wide is cut off, and the line of the focus around the button is not
    <div className="relative -m-1 flex min-w-0 shrink overflow-hidden p-1">
      {/* Icon only: the database icon, or the logos of the sources in use. The button is still
          named "Choose Sources" (or the sources in use), and its tooltip says the same. */}
      <FreeFormInputContextBadge
        buttonRef={buttonRef}
        icon={icon}
        label={label}
        isExpanded={false}
        hasSelection={false}
        showChevron={false}
        isOpen={open}
        disabled={disabled}
        // The logos of several sources are wider than the 28px icon-only target
        className={selectedSlugs.length > 0 ? 'w-auto px-1.5' : undefined}
        data-tutorial="source-selector-button"
        onClick={() => setOpen(prev => !prev)}
        tooltip={selectedSlugs.length > 0 ? label : t("chat.sourcesTooltip")}
      />

      <SourceSelectorPopover
        open={open}
        onOpenChange={setOpen}
        anchorRef={buttonRef}
        sources={sources}
        selectedSlugs={selectedSlugs}
        onToggleSlug={onToggleSlug}
        onBrowseConnectors={() => openDirectory('connector')}
        below={below}
      />
    </div>
  )
}
