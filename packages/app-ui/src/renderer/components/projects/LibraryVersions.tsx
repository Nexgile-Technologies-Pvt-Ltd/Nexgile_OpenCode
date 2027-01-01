/**
 * ART-03 (#236): a Library file's versions. The row shows its current version ("v3"), and
 * **Versions** lists each kept version with its date and size: **Open** opens that version in the
 * app (ART-02's deliverable preview), **Restore** makes an earlier one the current one, as a new
 * version (history is never rewritten).
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { ExternalLink, History, RotateCcw } from 'lucide-react'
import type { ProjectLibraryEntry, ProjectLibraryVersionEntry } from '@nexgile/shared/projects'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

interface LibraryVersionsProps {
  entry: ProjectLibraryEntry
  busy: boolean
  formatSize: (bytes: number) => string
  onOpen: (version: ProjectLibraryVersionEntry) => void
  /** Absent: the person may read the versions, not bring one back. */
  onRestore?: (version: ProjectLibraryVersionEntry) => Promise<void> | void
}

/** The "v3" badge: shown once a file has more than one version. */
export function LibraryVersionBadge({ entry }: { entry: ProjectLibraryEntry }) {
  const { t } = useTranslation()
  if (entry.kind !== 'file' || (entry.versionList?.length ?? 0) < 2) return null
  return (
    <span
      role="img"
      className="shrink-0 rounded-sm bg-fill-hover px-1 text-label-sm text-secondary tabular-nums"
      aria-label={t('projectLibrary.versionLabel', { n: entry.version })}
      data-testid="library-version-badge"
    >
      {t('projectLibrary.versionShort', { n: entry.version })}
    </span>
  )
}

export function LibraryVersions({ entry, busy, formatSize, onOpen, onRestore }: LibraryVersionsProps) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const versions = entry.versionList ?? []
  if (entry.kind !== 'file' || versions.length < 2) return null
  // Newest first, as the Library lists its files.
  const shown = [...versions].reverse()
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="sm"
          variant="ghost"
          aria-label={t('projectLibrary.versionsOf', { name: entry.name })}
          data-testid="library-versions"
        >
          <History className="size-3.5" />
          {t('projectLibrary.versions')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[min(26rem,var(--radix-popover-content-available-height))] w-[26rem] max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain p-1" data-testid="library-versions-list">
        <ul aria-label={t('projectLibrary.versionsOf', { name: entry.name })}>
          {shown.map((version) => {
            const label = t('projectLibrary.versionShort', { n: version.n })
            return (
              <li
                key={version.n}
                className="flex min-h-10 items-center gap-2 rounded-sm px-2 py-1.5"
                data-testid="library-version-row"
                data-version={version.n}
                data-current={version.current ? 'true' : 'false'}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-label text-foreground">
                    <span className="tabular-nums">{label}</span>
                    {version.current && <span className="text-label-sm text-tertiary">{t('projectLibrary.versionCurrent')}</span>}
                    {version.restoredFrom !== undefined && (
                      <span className="truncate text-label-sm text-tertiary">
                        {t('projectLibrary.versionRestoredFrom', { n: version.restoredFrom })}
                      </span>
                    )}
                  </div>
                  <div className="truncate whitespace-nowrap text-label-sm text-tertiary tabular-nums">
                    {new Date(version.copiedAt).toLocaleString(shownLocale(), { dateStyle: 'medium', timeStyle: 'short' })} · {formatSize(version.size)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={t('projectLibrary.openVersion', { name: entry.name, n: version.n })}
                  onClick={() => { setOpen(false); onOpen(version) }}
                  data-testid="library-version-open"
                >
                  <ExternalLink className="size-3.5" />
                  {t('deliverables.open')}
                </Button>
                {!version.current && onRestore && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={t('projectLibrary.restoreVersion', { name: entry.name, n: version.n })}
                    disabled={busy}
                    onClick={() => { setOpen(false); void onRestore(version) }}
                    data-testid="library-version-restore"
                  >
                    <RotateCcw className="size-3.5" />
                    {t('projectLibrary.restore')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
