/**
 * The document's headings as a navigation landmark (SPC-03 step 8): choosing one puts the cursor at that heading and
 * scrolls to it. Entries are keyed by their text and how many headings before them have the same text, so typing
 * that moves the headings changes nothing here.
 */
import { memo, useId, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { OutlineEntry } from './presence'

/** One key per entry: its text, and the count of earlier entries with the same text. */
export function outlineKeys(entries: readonly OutlineEntry[]): string[] {
  const seen = new Map<string, number>()
  return entries.map(entry => {
    const n = seen.get(entry.text) ?? 0
    seen.set(entry.text, n + 1)
    return `${n}:${entry.text}`
  })
}

/**
 * The sidebar owns scrolling. A long outline can be folded to reach the document panels directly; below the tree of the new
 * screens it is closed instead (`onClose`). `onGo` gets the entry's index in `entries`.
 */
export const Outline = memo(function Outline({ entries, onGo, onClose }: { entries: readonly OutlineEntry[]; onGo: (index: number) => void; onClose?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const listId = useId()
  const [expanded, setExpanded] = useState(true)
  if (entries.length === 0 && !onClose) return null
  const top = entries.reduce((lowest, entry) => Math.min(lowest, entry.level), Infinity)
  const keys = outlineKeys(entries)
  return (
    <nav aria-label={t('specs.editor.outline.label')} className="flex flex-col gap-1" data-outline="">
      <h2 className="text-label-sm font-semibold text-foreground/70">
        {onClose ? (
          <span className="flex min-h-7 items-center justify-between gap-2">
            {t('specs.editor.outline.title')}
            <button type="button" className="frame-button" aria-label={t('specs.frame.closeOutline')} title={t('specs.frame.closeOutline')} onClick={onClose} data-outline-close=""><X aria-hidden="true" /></button>
          </span>
        ) : (
          <button type="button" className="flex min-h-7 w-full items-center justify-between gap-2 rounded-md text-start hover:text-accent"
            aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(value => !value)}>
            {t('specs.editor.outline.title')}
            <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${expanded ? '' : '-rotate-90 rtl:rotate-90'}`} />
          </button>
        )}
      </h2>
      {entries.length === 0 && <p className="text-label-sm text-foreground/70">{t('specs.frame.outlineEmpty')}</p>}
      <ul id={listId} hidden={!expanded} className="flex flex-col gap-0.5">
        {entries.map((entry, index) => (
          <li key={keys[index]} style={{ paddingInlineStart: `${(entry.level - top) * 0.75}rem` }}>
            <button
              type="button"
              className="min-h-6 w-full truncate rounded px-1.5 py-0.5 text-left text-label-sm text-foreground/80 hover:bg-foreground/[0.06]"
              title={entry.text}
              onClick={() => onGo(index)}
              data-outline-entry={entry.level}
            >
              {entry.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
})
