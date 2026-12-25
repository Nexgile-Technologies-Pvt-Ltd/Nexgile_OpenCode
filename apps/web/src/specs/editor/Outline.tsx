/**
 * The document's headings as a navigation landmark (SPC-03 step 8): choosing one puts the cursor at that heading and
 * scrolls to it. Entries are keyed by their text and how many headings before them have the same text, so typing
 * that moves the headings changes nothing here.
 */
import { memo } from 'react'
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
 * The list takes at most two fifths of the window's height and scrolls: a design with thirty headings would push the
 * side panel below it (comments, checks, the agent) off the screen. `onGo` gets the entry's index in `entries`. Drawn
 * again only when `entries` or `onGo` change.
 */
export const Outline = memo(function Outline({ entries, onGo }: { entries: readonly OutlineEntry[]; onGo: (index: number) => void }) {
  const { t } = useTranslation()
  if (entries.length === 0) return null
  const top = entries.reduce((lowest, entry) => Math.min(lowest, entry.level), Infinity)
  const keys = outlineKeys(entries)
  return (
    <nav aria-label={t('specs.editor.outline.label')} className="flex flex-col gap-1" data-outline="">
      <h2 className="text-label-sm font-semibold text-foreground/70">{t('specs.editor.outline.title')}</h2>
      <ul className="flex max-h-[40vh] flex-col gap-0.5 overflow-y-auto">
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
