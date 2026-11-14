import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, Code, FileText } from 'lucide-react'
import { cn } from '../../../lib/utils'
import type { TurnFileChange } from './work-log-summary'
import { SIZE_CONFIG } from './turn-classes'

// Code files show </> and other files a page, as in Claude Code
const CODE_FILE = /\.(c|cc|cpp|cs|css|go|h|html?|java|jsx?|json|kt|mjs|cjs|php|py|rb|rs|scss|sh|sql|swift|tsx?|vue|ya?ml|xml)$/i

/** Files listed before "See all" folds the rest in */
export const TURN_CHANGES_SHOWN = 5

export interface TurnChangesCardProps {
  files: TurnFileChange[]
  /** Open the review of the turn's changes, at this file (none: from the top) */
  onOpenChanges?: (path?: string) => void
  /** Undo for the latest turn (the app's revert button), at the card's top right */
  action?: React.ReactNode
}

function DiffStats({ additions, deletions }: { additions: number; deletions: number }) {
  if (additions === 0 && deletions === 0) return null
  return (
    <span className="shrink-0 whitespace-nowrap text-label-sm tabular-nums">
      {additions > 0 && <span className="text-success">+{additions}</span>}
      {additions > 0 && deletions > 0 && ' '}
      {deletions > 0 && <span className="text-destructive">−{deletions}</span>}
    </span>
  )
}

const ROW = 'flex min-h-8 min-w-0 items-center gap-2 px-3 text-left text-label'
const ROW_BUTTON = 'transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant active:bg-fill-pressed focus-visible:-outline-offset-2'

/**
 * The files a turn changed, under its answer, as Claude Code shows them: "Edited 2 files" with
 * Undo, one row per file with the lines added and removed (opens its diff), and See all with
 * the totals (opens the review, Accept / Reject per hunk). It replaces the "Review changes"
 * button and the "This turn changed 2 files · Revert" line.
 */
export function TurnChangesCard({ files, onOpenChanges, action }: TurnChangesCardProps) {
  const { t } = useTranslation()
  if (files.length === 0) return null
  const allEdited = files.every(file => file.edited)
  const shown = files.slice(0, TURN_CHANGES_SHOWN)
  const additions = files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0)
  const title = allEdited
    ? t('turnCard.changes.edited', { count: files.length })
    : t('turnCard.changes.changed', { count: files.length })

  return (
    <div
      role="group"
      aria-label={title}
      data-turn-changes="true"
      className="flex min-w-0 select-none flex-col overflow-hidden rounded-lg border border-default divide-y divide-separator"
    >
      <div className={cn(ROW, 'justify-between text-secondary')}>
        <span className="min-w-0 truncate">{title}</span>
        {action}
      </div>
      {shown.map(file => {
        const content = (
          <>
            {CODE_FILE.test(file.name)
              ? <Code aria-hidden className={cn(SIZE_CONFIG.iconSize, 'shrink-0 text-tertiary')} />
              : <FileText aria-hidden className={cn(SIZE_CONFIG.iconSize, 'shrink-0 text-tertiary')} />}
            <span className="min-w-0 flex-1 truncate text-foreground">{file.name}</span>
            <DiffStats additions={file.additions} deletions={file.deletions} />
          </>
        )
        return onOpenChanges ? (
          <button
            key={file.path}
            type="button"
            title={file.path}
            onClick={() => onOpenChanges(file.path)}
            className={cn(ROW, ROW_BUTTON)}
          >
            {content}
          </button>
        ) : (
          <div key={file.path} title={file.path} className={ROW}>{content}</div>
        )
      })}
      {onOpenChanges && (
        <button type="button" onClick={() => onOpenChanges()} className={cn(ROW, ROW_BUTTON, 'text-secondary')}>
          <span className="min-w-0 flex-1 truncate">
            {files.length > shown.length
              ? t('turnCard.changes.seeAllCount', { count: files.length })
              : t('turnCard.changes.seeAll')}
          </span>
          <DiffStats additions={additions} deletions={deletions} />
          <ChevronRight aria-hidden className={cn(SIZE_CONFIG.iconSize, 'shrink-0 text-tertiary')} />
        </button>
      )}
    </div>
  )
}
